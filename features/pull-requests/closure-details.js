(() => {
  'use strict';

  const MARKER = 'data-fractured-closure-details';
  const SUMMARY = '[data-component="PageHeader.Description"] [class*="PullRequestHeaderSummary-module__summaryContainer"]';
  const EMBEDDED = 'script[data-target="react-app.embeddedData"]';

  function parseRoute(pathname) {
    const match = /^\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)\/?$/.exec(pathname);
    if (!match || match.slice(1, 3).some(part => part === '.' || part === '..')) return null;
    return { owner: match[1], repository: match[2], number: Number(match[3]), path: match[0].replace(/\/$/, '') };
  }

  function timestamp(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
      ? Date.parse(value) : NaN;
  }

  function closedPull(layout, route) {
    const pull = layout?.pullRequest;
    if (!route || layout?.repository?.ownerLogin?.toLowerCase() !== route.owner.toLowerCase()
      || layout.repository.name?.toLowerCase() !== route.repository.toLowerCase()
      || pull?.number !== route.number || pull.state !== 'CLOSED' || pull.mergeCommitSha !== null
      || !Number.isFinite(timestamp(pull.closedTime))) return null;
    return { ...route, closedTime: pull.closedTime };
  }

  function login(value) {
    return typeof value === 'string' && /^[a-z\d][a-z\d-]*(?:\[bot\])?$/i.test(value) ? value : '';
  }

  function closureActor(data, candidate) {
    const time = timestamp(candidate?.closedTime);
    if (!Number.isFinite(time) || !Array.isArray(data?.timeline)
      || !Array.isArray(data?.summary?.closed?.events)) return '';
    const type = item => item?.additionalInfo?.issueEvent?.eventType;
    const matching = data.timeline.filter(item => type(item) === 'closed' && timestamp(item.timestamp) === time);
    const summaries = data.summary.closed.events.filter(item => type(item) === 'closed' && timestamp(item.timestamp) === time);
    if (matching.length !== 1 || summaries.length !== 1) return '';
    const [event] = matching;
    const actor = login(event.user?.displayLogin);
    const summaryLogin = login(summaries[0].user?.login);
    if (!/^IssueEvent_\d+$/.test(event.id || '') || !actor || !summaryLogin
      || actor.toLowerCase() !== summaryLogin.toLowerCase()) return '';
    return actor;
  }

  function formatDate(value, locale, timeZone) {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(value));
  }

  async function fetchActor(candidate, fetchPage, headers = {}) {
    const time = timestamp(candidate?.closedTime);
    if (!Number.isFinite(time) || !parseRoute(candidate.path)) return '';
    const query = new URLSearchParams({ since: new Date(time - 60_000).toISOString() });
    const url = new URL(candidate.path + '/page_data/catch_up?' + query, 'https://github.com');
    try {
      const response = await fetchPage(url.href, {
        headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...headers },
        credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok || response.redirected || response.url !== url.href) return '';
      return closureActor(await response.json(), candidate);
    } catch {
      return '';
    }
  }

  function readLayout(page) {
    for (const script of page.querySelectorAll(EMBEDDED)) {
      try {
        const layout = JSON.parse(script.textContent)?.payload?.pullRequestsLayoutRoute;
        if (layout) return layout;
      } catch { /* Ignore stale or invalid embedded data. */ }
    }
    return null;
  }

  let cached = null;
  let queued = false;

  function render() {
    queued = false;
    const route = parseRoute(location.pathname);
    const header = document.querySelector(SUMMARY);
    const candidate = closedPull(readLayout(document), route);
    const key = header && candidate ? candidate.path + ':' + candidate.closedTime : '';
    const old = document.querySelector('[' + MARKER + ']');
    if (!key) {
      cached = null;
      old?.remove();
      return;
    }
    if (cached?.key !== key) {
      const entry = cached = { key, actor: '' };
      const headers = {};
      const nonce = document.querySelector('meta[name="fetch-nonce"]')?.content;
      const release = document.querySelector('meta[name="release"]')?.content;
      if (nonce) headers['X-Fetch-Nonce'] = nonce;
      if (release) headers['X-GitHub-Client-Version'] = release;
      fetchActor(candidate, window.fetch.bind(window), headers).then(actor => {
        if (cached !== entry) return; // Navigation or reopening superseded it.
        entry.actor = actor;
        schedule();
      });
    }

    // Keep GitHub's native state controls and relative timestamp unchanged.
    const signature = key + ':' + cached.actor;
    if (old?.parentElement === header && old.getAttribute(MARKER) === signature) return;
    old?.remove();
    const details = document.createElement('span');
    details.className = 'color-fg-muted';
    details.setAttribute(MARKER, signature);
    details.style.marginInlineStart = '0.5em';
    details.append('· Closed');
    if (cached.actor) {
      const profile = document.createElement('a');
      profile.href = cached.actor.endsWith('[bot]') ? '/apps/' + cached.actor.slice(0, -5) : '/' + cached.actor;
      profile.textContent = cached.actor;
      details.append(' by ', profile);
    }
    const activity = document.createElement('a');
    activity.href = candidate.path + '?panel=timeline';
    activity.textContent = formatDate(candidate.closedTime);
    activity.setAttribute('aria-label', 'View closure in the activity timeline, ' + activity.textContent);
    details.append(' on ', activity);
    header.append(details);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(render);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseRoute, closedPull, closureActor, formatDate, fetchActor };
    return;
  }

  if (location.hostname !== 'github.com') return;
  new MutationObserver(schedule).observe(document, { childList: true, subtree: true, characterData: true });
  document.addEventListener('turbo:load', schedule);
  document.addEventListener('pjax:end', schedule);
  window.addEventListener('popstate', schedule);
  schedule();
})();
