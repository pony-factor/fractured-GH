(() => {
  'use strict';

  const ROW_SELECTOR = '.notifications-list-item, li[data-notification-id], [data-testid="notification-row"], [data-testid="notification-list-item"]';
  const DONE_PATH = '/notifications/beta/archive';
  const POLL_INTERVAL_MS = 60_000;
  const MIN_RETRY_MS = 5 * 60_000;
  const MAX_DONE_PER_POLL = 10;

  function pruneExpiredEntries(entries, timestamp, now = Date.now()) {
    for (const [key, entry] of entries) {
      if (now - timestamp(entry) >= MIN_RETRY_MS) entries.delete(key);
    }
  }

  function normalizeAccount(value) {
    const account = String(value || '').trim()
      .replace(/^https?:\/\/github\.com\/(?:apps\/)?/i, '')
      .replace(/^@+/, '').replace(/\/+$/, '').toLowerCase();
    return /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/.test(account) ? account : '';
  }

  function accountFromHref(href) {
    if (!href) return null;
    try {
      const url = new URL(href, 'https://github.com');
      if (url.hostname !== 'github.com') return null;
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length === 2 && segments[0] === 'apps') {
        const name = normalizeAccount(segments[1]);
        return name ? name + '[bot]' : null;
      }
      if (segments.length !== 1) return null;
      return normalizeAccount(decodeURIComponent(segments[0])) || null;
    } catch {
      return null;
    }
  }

  function isMutedActor(actor, mutedAccounts) {
    if (!actor) return false;
    return mutedAccounts.has(actor)
      || (actor.endsWith('[bot]') && mutedAccounts.has(actor.slice(0, -5)));
  }

  function notificationParticipants(row) {
    const stack = row.querySelector('.AvatarStack');
    if (!stack) return null;
    // Avatar stacks are participants, not "last actor". A +N means that
    // GitHub has hidden other participants, potentially including a human.
    if (/\+\s*\d+\b/.test(stack.textContent || '')) return null;
    const accounts = visibleParticipants(row);
    return accounts.length && accounts.every(Boolean) ? accounts : null;
  }

  function visibleParticipants(row) {
    return [...row.querySelectorAll('.AvatarStack-body a[href]')]
      .map((link) => accountFromHref(link.getAttribute('href')));
  }

  function isSaved(row) {
    return row.classList?.contains('notification-starred')
      || Boolean(row.querySelector('.notification-starred, [aria-label="Saved"], [data-state="saved"]'));
  }

  function isMutedAccountNotification(row, mutedAccounts) {
    if (!mutedAccounts.size || isSaved(row)) return false;
    const participants = notificationParticipants(row);
    return Boolean(participants?.length && participants.every((account) => isMutedActor(account, mutedAccounts)));
  }

  function notificationLink(row) {
    const href = row.querySelector('a[href*="notification_referrer_id="]')?.getAttribute('href');
    if (!href) return null;
    try {
      const url = new URL(href, 'https://github.com');
      return url.origin === 'https://github.com' && url.searchParams.get('notification_referrer_id') ? url : null;
    } catch {
      return null;
    }
  }

  function notificationComment(url) {
    if (!url || !/^\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/\d+$/.test(url.pathname)
      || !/^#issuecomment-\d+$/.test(url.hash)) return null;
    // The notification referrer can mark the thread read. Fetch the plain page.
    return { path: url.pathname, id: url.hash.slice(1) };
  }

  function pullRequestActivity(url) {
    if (!url) return null;
    const event = /^#event-(\d+)$/.exec(url.hash);
    if (event && /^\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url.pathname)) {
      return { kind: 'merge', path: url.pathname, id: 'IssueEvent_' + event[1] };
    }
    if (url.hash) return null;
    const changes = /^\/[\w.-]+\/[\w.-]+\/pull\/\d+\/changes\/(?:(?<base>[a-f0-9]{40})\.\.)?(?<head>[a-f0-9]{40})$/.exec(url.pathname);
    if (changes) return { kind: 'changes', path: url.pathname, ...changes.groups };
    const commit = /^\/[\w.-]+\/[\w.-]+\/commit\/([a-f0-9]{40})$/.exec(url.pathname);
    return commit ? { kind: 'commit', path: url.pathname, head: commit[1] } : null;
  }

  function closedPullCandidate(row, url) {
    if (!url || url.hash || !/^\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(url.pathname)
      || url.pathname.split('/').some(part => part === '.' || part === '..')) return null;
    // Only the actual reason label, never text from the notification title.
    const marker = [...row.querySelectorAll('[data-testid="notification-reason"], .notification-reason, p, span')]
      .some(node => !node.closest('a, button') && /^state\s+change$/i.test(node.textContent.trim()));
    return marker ? { path: url.pathname } : null;
  }

  function eventTimestamp(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return NaN;
    return Math.floor(Date.parse(value) / 1000) * 1000;
  }

  function verifiedCloseActor(layout, data, candidate, timestamp) {
    const [, owner, repo, , number] = candidate.path.split('/');
    const pull = layout?.pullRequest;
    const time = eventTimestamp(timestamp);
    if (!Number.isFinite(time) || normalizeAccount(layout?.repository?.ownerLogin) !== owner.toLowerCase()
      || layout?.repository?.name?.toLowerCase() !== repo.toLowerCase()
      || pull?.number !== Number(number) || pull.state !== 'CLOSED' || pull.mergeCommitSha !== null
      || !Array.isArray(data?.timeline)) return '';
    const summary = data.summary;
    const closed = summary?.closed;
    if (closed?.count !== 1 || !Array.isArray(closed.events) || closed.events.length !== 1
      || summary.reopened?.count || summary.merged?.count) return '';
    const eventType = item => item?.additionalInfo?.issueEvent?.eventType;
    const transitions = data.timeline.filter(item => ['closed', 'reopened', 'merged'].includes(eventType(item)));
    if (transitions.length !== 1) return '';
    const [event] = transitions;
    const [combined] = closed.events;
    const actor = normalizeAccount(event.user?.displayLogin);
    if (!actor || eventType(event) !== 'closed' || eventType(combined) !== 'closed'
      || !/^IssueEvent_\d+$/.test(event.id || '') || eventTimestamp(event.timestamp) !== time
      || eventTimestamp(combined.timestamp) !== time || normalizeAccount(combined.user?.login) !== actor) return '';
    return actor;
  }

  async function fetchClosedActor(candidate, timestamp, fetchPage, readLayout) {
    const time = eventTimestamp(timestamp);
    if (!Number.isFinite(time)) return '';
    const query = new URLSearchParams({ since: new Date(time - MIN_RETRY_MS).toISOString() });
    const timelinePath = candidate.path + '/page_data/catch_up?' + query;
    // Plain, same-origin GETs only. No referrer ID, redirect, or browser visit.
    const confirmed = (response, path) => response.ok && !response.redirected
      && response.url === new URL(path, 'https://github.com').href;
    try {
      const timeline = await fetchPage(timelinePath);
      if (!confirmed(timeline, timelinePath)) return '';
      const data = await timeline.json();
      if (data?.summary?.closed?.count !== 1) return '';
      const page = await fetchPage(candidate.path, { html: true });
      if (!confirmed(page, candidate.path)) return '';
      return verifiedCloseActor(readLayout(await page.text()), data, candidate, timestamp);
    } catch {
      return '';
    }
  }

  function mergeActor(data, id) {
    if (!Array.isArray(data?.timeline)) return '';
    const item = data.timeline.find((item) => item?.id === id);
    if (item?.additionalInfo?.issueEvent?.eventType !== 'merged') return '';
    return normalizeAccount(item.user?.displayLogin);
  }

  function mergedForkBranch(route, activity, event, authors) {
    const pull = route?.pullRequest;
    const [, owner, repository, , number] = activity.path.split('/');
    if (normalizeAccount(route?.repository?.ownerLogin) !== owner.toLowerCase()
      || route?.repository?.name?.toLowerCase() !== repository.toLowerCase()
      || pull?.number !== Number(number) || pull.state !== 'MERGED'
      || !authors.has(normalizeAccount(pull.author?.login))
      || event?.eventType !== 'merged' || event.commitOid !== pull.mergeCommitSha
      || !/^[a-f0-9]{40}$/.test(pull.headSha) || event.checksCommitOid !== pull.headSha) return null;

    const headOwner = normalizeAccount(pull.headRepositoryOwnerLogin);
    const headRepo = pull.headRepositoryName;
    const branch = pull.headBranch;
    if (!headOwner || !/^[\w.-]+$/.test(headRepo || '')
      || headRepo === '.' || headRepo === '..'
      || (headOwner === owner.toLowerCase() && headRepo.toLowerCase() === repository.toLowerCase())
      || typeof branch !== 'string' || branch.split('/').some(part => !part || part === '.' || part === '..')) return null;
    return {
      path: '/' + headOwner + '/' + headRepo + '/tree/' + branch.split('/').map(encodeURIComponent).join('/'),
      branch, oid: pull.headSha,
    };
  }

  async function cleanMergedBranch({ activity, timestamp, authors, fetchPage, readLayout, current }) {
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time) || activity.kind !== 'merge') return false;
    const token = new URLSearchParams({ since: new Date(time - MIN_RETRY_MS).toISOString() });
    const activityResponse = await fetchPage(activity.path + '/page_data/catch_up?' + token);
    if (!activityResponse.ok) return false;
    const data = await activityResponse.json();
    const event = Array.isArray(data?.timeline)
      ? data.timeline.find(item => item?.id === activity.id)?.additionalInfo?.issueEvent : null;
    if (event?.eventType !== 'merged' || !current()) return false;

    const pullPage = await fetchPage(activity.path, { html: true });
    if (!pullPage.ok) return false;
    const head = mergedForkBranch(readLayout(await pullPage.text()), activity, event, authors);
    if (!head || !current()) return false;

    const mergeBox = await fetchPage(activity.path + '/page_data/merge_box');
    if (!mergeBox.ok) return false;
    const pullRequest = (await mergeBox.json())?.pullRequest;
    if (pullRequest?.state !== 'MERGED' || pullRequest.viewerCanDeleteHeadRef !== true
      || pullRequest.headRefName !== head.branch) return false;

    const branchPage = await fetchPage(head.path);
    if (!branchPage.ok) return false;
    const ref = (await branchPage.json())?.payload?.codeViewTreeRoute?.refInfo;
    if (ref?.refType !== 'branch' || ref.name !== head.branch || ref.currentOid !== head.oid || !current()) return false;

    // Use the permission-checked action on this PR so GitHub retains its Restore branch flow.
    const result = await fetchPage(activity.path + '/page_data/delete_head_ref', { method: 'POST' });
    if (!result.ok) return false;
    return (await fetchPage(head.path)).status === 404;
  }

  function commitActors(data, { kind, base, head }) {
    if (kind === 'commit') {
      const commit = data?.payload?.commitRoute?.commit;
      return commit?.oid === head && Array.isArray(commit.authors)
        ? commit.authors.map((author) => normalizeAccount(author?.login)) : [];
    }
    const route = data?.payload?.pullRequestsChangesWithRangeRoute;
    if (!Array.isArray(route?.commits)) return [];
    const last = route.commits.findIndex((commit) => commit?.oid === head);
    if (last < 0) return [];
    if (!base) {
      return route.commit?.oid === head ? [normalizeAccount(route.commits[last].actorLogin)] : [];
    }
    const range = route?.comparison?.selectedRange;
    if (range?.baseOid !== base || range.headOid !== head) return [];
    const first = route.commits.findIndex((commit) => commit?.oid === base);
    if (first < 0 || last <= first) return [];
    return route.commits.slice(first + 1, last + 1).map((commit) => normalizeAccount(commit?.actorLogin));
  }

  function singleCommitRangeActors(data, { base, head }) {
    const commit = data?.payload?.commitRoute?.commit;
    if (commit?.oid !== head || !Array.isArray(commit.parents)
      || commit.parents.length !== 1 || commit.parents[0] !== base) return [];
    return [normalizeAccount(commit.authors?.[0]?.login), normalizeAccount(commit.committer?.login)];
  }

  function commentAuthor(page, id) {
    const comment = page.getElementById(id);
    const link = comment?.querySelector('.timeline-comment-header a.author[href]');
    return accountFromHref(link?.getAttribute('href'));
  }

  function isInbox(location) {
    if (location.hostname !== 'github.com'
      || location.pathname.replace(/\/$/, '') !== '/notifications') return false;
    const query = (new URLSearchParams(location.search).get('query') || '').trim();
    return !/(?:^|\s|")is:(?:done|saved)(?=$|\s|")/i.test(query);
  }

  function notificationId(row) {
    const id = row.getAttribute('data-notification-id')
      || row.querySelector('input[name="notification_ids[]"]')?.value;
    return /^(?:\d+|NT_[A-Za-z0-9_-]+)$/.test(String(id || '')) ? String(id) : null;
  }

  function doneButton(row) {
    for (const form of row.querySelectorAll('form[action]')) {
      try {
        const action = new URL(form.getAttribute('action'), 'https://github.com');
        if (action.origin !== 'https://github.com' || action.pathname !== DONE_PATH) continue;
        const button = form.querySelector('button[type="submit"]');
        if (button && !button.disabled) return button;
      } catch {
        // Unknown form actions must never be invoked automatically.
      }
    }
    return null;
  }

  function createDoneRequest(row, page) {
    const id = notificationId(row);
    if (!id) return null;
    const form = row.querySelector('form[action="/notifications/beta/archive"]')
      || page.querySelector('.js-notification-bulk-action form[action="/notifications/beta/archive"]');
    if (!form) return null;
    const token = form.querySelector('input[name="authenticity_token"]')?.value
      || page.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
    if (!token) return null;
    // Always send exactly one verified notification ID. Never reuse a
    // bulk form's selected rows, and never submit a "mark all" action.
    const params = new URLSearchParams();
    params.set('authenticity_token', token);
    params.append('notification_ids[]', id);
    return params;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      normalizeAccount, accountFromHref, isMutedActor,
      notificationParticipants, isMutedAccountNotification, isInbox,
      notificationLink, notificationComment,
      notificationId, doneButton, createDoneRequest,
      cleanMergedBranch, pruneExpiredEntries, closedPullCandidate, verifiedCloseActor, fetchClosedActor,
    };
    return;
  }

  const priorityApi = globalThis.fracturedPriorityNotifications;
  let priority = null;
  let settingsGeneration = 0;
  let settingsReady = false;
  const isPriority = row => Boolean(priorityApi?.matches(row, priority));

  let mutedAccounts = new Set();
  let cleanupAuthors = null;
  let refreshTimer = null;
  let polling = false;
  const attempted = new Map();
  const actorLookups = new Map();
  let cleanupAttempts = new WeakMap();

  function pruneRetryCaches() {
    pruneExpiredEntries(attempted, time => time);
    pruneExpiredEntries(actorLookups, entry => entry.time);
  }

  async function fetchCommentAuthor({ path, id }) {
    try {
      // Signed-in and public GitHub can serve different versions of the timeline.
      for (const credentials of ['same-origin', 'omit']) {
        const response = await window.fetch(path, { credentials, redirect: 'manual' });
        if (!response.ok) continue;
        const page = new DOMParser().parseFromString(await response.text(), 'text/html');
        const author = commentAuthor(page, id);
        if (author) return author;
      }
    } catch {
      // Leave the notification alone if its author cannot be verified.
    }
    return null;
  }

  async function fetchActivityData(path) {
    const response = await window.fetch(path, {
      credentials: 'same-origin', redirect: 'manual',
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    });
    return response.ok ? response.json() : null;
  }

  async function fetchActivityActors(activity, timestamp) {
    try {
      let path = activity.path;
      if (activity.kind === 'merge') {
        const time = Date.parse(timestamp);
        if (!Number.isFinite(time)) return [];
        // GitHub's unread timestamp can trail the corresponding timeline event.
        const query = new URLSearchParams({ since: new Date(time - MIN_RETRY_MS).toISOString() });
        path += '/page_data/catch_up?' + query;
      }
      const data = await fetchActivityData(path);
      if (activity.kind === 'merge') return [mergeActor(data, activity.id)];
      const actors = commitActors(data, activity);
      if (actors.length || activity.kind !== 'changes' || !activity.base) return actors;
      // GitHub can redirect the range to an HTML page. Verify a one-commit
      // range from the head commit and its sole parent instead.
      const repository = activity.path.split('/').slice(0, 3).join('/');
      return singleCommitRangeActors(await fetchActivityData(repository + '/commit/' + activity.head), activity);
    } catch {
      return [];
    }
  }

  function lookupActors(key, lookup) {
    const cached = actorLookups.get(key);
    if (cached && Date.now() - cached.time < MIN_RETRY_MS) return cached.result;
    actorLookups.delete(key);
    if (actorLookups.size >= 100) actorLookups.delete(actorLookups.keys().next().value);
    const result = lookup();
    actorLookups.set(key, { time: Date.now(), result });
    return result;
  }

  function signedInAccount() {
    return normalizeAccount(document.querySelector('meta[name="user-login"]')?.content);
  }

  async function matchesMutedNotification(row, accounts, viewer) {
    if (isSaved(row)) return false;
    const matchesActor = (actor) => Boolean(actor) && (actor === viewer || isMutedActor(actor, accounts));
    const url = notificationLink(row);
    const close = closedPullCandidate(row, url);
    if (close) {
      if (!viewer) return false;
      const timestamp = notificationTime(row);
      const actor = await lookupActors('close:' + close.path + ':' + timestamp,
        () => fetchClosedActor(close, timestamp, fetchCleanupPage, readPullLayout));
      return actor === viewer && url.href === notificationLink(row)?.href
        && timestamp === notificationTime(row) && !isSaved(row)
        && Boolean(closedPullCandidate(row, notificationLink(row)));
    }
    const activity = pullRequestActivity(url);
    if (activity) {
      const timestamp = notificationTime(row);
      const key = url.pathname + url.hash + ':' + timestamp;
      const actors = await lookupActors(key, () => fetchActivityActors(activity, timestamp));
      return url.href === notificationLink(row)?.href && timestamp === notificationTime(row) && !isSaved(row)
        && actors.length > 0 && actors.every(matchesActor);
    }
    const comment = notificationComment(url);
    if (!comment) return isMutedAccountNotification(row, accounts);
    if (!visibleParticipants(row).some(matchesActor)) return false;
    const author = await lookupActors(url.pathname + url.hash, () => fetchCommentAuthor(comment));
    const current = notificationComment(notificationLink(row));
    return current?.id === comment.id && current.path === comment.path && !isSaved(row)
      && (author ? matchesActor(author) : isMutedAccountNotification(row, accounts));
  }

  function notificationTime(row) {
    return row.querySelector('relative-time')?.getAttribute('datetime') || '';
  }

  function fetchCleanupPage(path, { html = false, method = 'GET' } = {}) {
    const headers = {
      Accept: html ? 'text/html' : 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      'GitHub-Verified-Fetch': 'true',
    };
    if (!html) headers['GitHub-Is-React'] = 'true';
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const nonce = document.querySelector('meta[name="fetch-nonce"]')?.content;
    const release = document.querySelector('meta[name="release"]')?.content;
    if (nonce) headers['X-Fetch-Nonce'] = nonce;
    if (release) headers['X-GitHub-Client-Version'] = release;
    return window.fetch(path, {
      method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
  }

  function readPullLayout(html) {
    const page = new DOMParser().parseFromString(html, 'text/html');
    const data = page.querySelector('script[data-target="react-app.embeddedData"]')?.textContent;
    return data && JSON.parse(data)?.payload?.pullRequestsLayoutRoute;
  }

  function showBranchCleanup(row) {
    if (row.querySelector('[data-fractured-branch-cleanup]')) return;
    const status = document.createElement('span');
    status.className = 'color-fg-muted text-small ml-2';
    Object.assign(status.style, {
      display: 'inline-flex',
      alignSelf: 'center',
      alignItems: 'center',
      flexShrink: '0',
      maxInlineSize: '45%',
      padding: '2px 8px',
      border: '1px solid var(--borderColor-muted, var(--color-border-muted))',
      borderRadius: '999px',
      backgroundColor: 'var(--bgColor-neutral-muted, var(--color-neutral-muted))',
      lineHeight: '1.25',
      textAlign: 'center',
    });
    status.setAttribute('role', 'status');
    status.setAttribute('data-fractured-branch-cleanup', '');
    status.textContent = 'Fractured deleted the branch';
    row.querySelector('a[href*="notification_referrer_id="]')?.after(status);
  }

  async function cleanInboxBranch(row, viewer) {
    const settings = cleanupAuthors;
    if (!settings || !viewer || isSaved(row) || !window.navigator?.locks) return;
    const url = notificationLink(row);
    const activity = pullRequestActivity(url);
    if (activity?.kind !== 'merge') return;
    const key = 'fracturedDeletedBranch:' + viewer + ':' + activity.path + ':' + activity.id;
    if (cleanupAttempts.get(row) === key) return;
    cleanupAttempts.set(row, key);
    const timestamp = notificationTime(row);
    const pageUrl = window.location.href;
    const current = () => cleanupAuthors === settings && isInbox(window.location)
      && window.location.href === pageUrl && signedInAccount() === viewer
      && row.isConnected && !isSaved(row) && notificationLink(row)?.href === url.href;
    try {
      await window.navigator.locks.request('fractured-merged-branch-cleanup', async () => {
        if (!current()) return;
        if ((await chrome.storage.local.get(key))[key]) {
          if (current()) showBranchCleanup(row);
          return;
        }
        const deleted = await cleanMergedBranch({
          activity, timestamp, authors: new Set([viewer, ...settings]),
          fetchPage: fetchCleanupPage, readLayout: readPullLayout, current,
        });
        if (!deleted) return;
        await chrome.storage.local.set({ [key]: true });
        if (current()) showBranchCleanup(row);
      });
    } catch {
      // Leave the notification unchanged when GitHub cannot verify or delete its branch.
    }
  }

  function attemptKey(row) {
    const id = notificationId(row);
    return id ? id + ':' + notificationTime(row) : null;
  }

  function mayAttempt(row) {
    const key = attemptKey(row);
    if (!key) return false;
    const previous = attempted.get(key);
    if (previous && Date.now() - previous < MIN_RETRY_MS) return false;
    attempted.set(key, Date.now());
    return true;
  }

  async function checkVisibleInbox() {
    const viewer = signedInAccount();
    if (!settingsReady || (!mutedAccounts.size && !viewer) || !isInbox(window.location)) return;
    const generation = settingsGeneration;
    pruneRetryCaches();
    const accounts = mutedAccounts;
    const pageUrl = window.location.href;
    for (const row of document.querySelectorAll(ROW_SELECTOR)) {
      if (generation !== settingsGeneration || accounts !== mutedAccounts || pageUrl !== window.location.href) return;
      await cleanInboxBranch(row, viewer);
      if (isPriority(row)) continue;
      const key = attemptKey(row);
      if (!key || !await matchesMutedNotification(row, accounts, viewer)) continue;
      if (generation !== settingsGeneration || accounts !== mutedAccounts || pageUrl !== window.location.href || viewer !== signedInAccount()) return;
      if (isPriority(row)) continue;
      if (row.isConnected === false || attemptKey(row) !== key) continue;
      const button = doneButton(row);
      if (!button || !mayAttempt(row)) continue;
      // Use GitHub's native per-thread Done action; it marks the thread
      // done/read on GitHub rather than just hiding its DOM node.
      button.click();
    }
  }

  function scheduleRefresh() {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(checkVisibleInbox, 100);
  }

  async function pollInbox() {
    pruneRetryCaches();
    const viewer = signedInAccount();
    if (!settingsReady || (!mutedAccounts.size && !viewer) || polling || document.hidden || window.location.hostname !== 'github.com'
      || isInbox(window.location)) return;
    polling = true;
    const generation = settingsGeneration;
    try {
      const response = await window.fetch('/notifications?query=is%3Aunread', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'text/html', 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!response.ok || response.redirected) return;
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      const accounts = mutedAccounts;
      let completed = 0;
      for (const row of page.querySelectorAll(ROW_SELECTOR)) {
        if (completed >= MAX_DONE_PER_POLL) break;
        if (generation !== settingsGeneration || accounts !== mutedAccounts) break;
        if (isPriority(row)) continue;
        if (!await matchesMutedNotification(row, accounts, viewer)) continue;
        if (generation !== settingsGeneration || accounts !== mutedAccounts || isInbox(window.location) || viewer !== signedInAccount()) break;
        if (isPriority(row)) continue;
        const body = createDoneRequest(row, page);
        if (!body || !mayAttempt(row)) continue;
        const result = await window.fetch(DONE_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            Accept: 'text/html',
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: body.toString(),
          redirect: 'manual',
        });
        // A failed or unknown response is not proof that a thread is done.
        if (result.ok) completed++;
      }
    } catch {
      // Network failures must not change the notification state locally.
    } finally {
      polling = false;
    }
  }

  async function loadSettings() {
    const generation = ++settingsGeneration;
    settingsReady = false;
    const settings = await chrome.storage.local.get({
      mutedInboxAccounts: [],
      deleteMergedInboxBranches: false,
      mergedBranchCleanupAuthors: [],
      ...priorityApi?.SETTINGS,
    });
    if (generation !== settingsGeneration) return;
    priority = priorityApi?.preferences(settings);
    settingsReady = true;
    mutedAccounts = new Set(
      (Array.isArray(settings.mutedInboxAccounts) ? settings.mutedInboxAccounts : [])
        .map(normalizeAccount).filter(Boolean),
    );
    cleanupAuthors = settings.deleteMergedInboxBranches === true
      ? (Array.isArray(settings.mergedBranchCleanupAuthors) ? settings.mergedBranchCleanupAuthors : [])
        .map(normalizeAccount).filter(Boolean)
      : null;
    cleanupAttempts = new WeakMap();
    scheduleRefresh();
    void pollInbox();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes.mutedInboxAccounts
      || changes.deleteMergedInboxBranches || changes.mergedBranchCleanupAuthors
      || changes.priorityPullRequests || changes.priorityInboxAccounts)) return;
    void loadSettings();
  });

  document.addEventListener('turbo:load', scheduleRefresh);
  document.addEventListener('pjax:end', scheduleRefresh);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void pollInbox();
  });
  const observer = new MutationObserver(scheduleRefresh);
  function start() {
    if (!document.documentElement) {
      window.setTimeout(start, 100);
      return;
    }
    observer.observe(document.documentElement, { childList: true, subtree: true });
    scheduleRefresh();
  }
  start();
  void loadSettings();
  window.setInterval(() => void pollInbox(), POLL_INTERVAL_MS);
})();
