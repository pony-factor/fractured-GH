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

  function candidateKey(candidate) {
    return candidate ? candidate.path + ':' + candidate.closedTime : '';
  }

  function createController({ page, location, fetchPage, schedule }) {
    let currentKey = '';
    let actor = '';
    let generation = 0;

    function refresh() {
      const route = parseRoute(location.pathname);
      const header = page.querySelector(SUMMARY);
      const candidate = closedPull(readLayout(page), route);
      const key = header ? candidateKey(candidate) : '';
      if (key !== currentKey) {
        currentKey = key;
        actor = '';
        generation++;
        if (key) {
          const token = generation;
          const headers = {};
          const nonce = page.querySelector('meta[name="fetch-nonce"]')?.content;
          const release = page.querySelector('meta[name="release"]')?.content;
          if (nonce) headers['X-Fetch-Nonce'] = nonce;
          if (release) headers['X-GitHub-Client-Version'] = release;
          fetchActor(candidate, fetchPage, headers).then(result => {
            if (token !== generation || key !== currentKey) return;
            actor = result;
            schedule(refresh);
          });
        }
      }

      // Keep React's own relative timestamp and all its controls intact. Never
      // render a result fetched for a different PR after client-side navigation.
      const original = page.querySelectorAll('[' + MARKER + ']');
      for (const element of original) {
        if (!key || element.getAttribute(MARKER) !== key || element.parentElement !== header) element.remove();
      }
      if (!key || !header) return;

      const signature = key + ':' + actor;
      const existing = header.querySelector('[' + MARKER + ']');
      if (existing?.getAttribute('data-fractured-closure-signature') === signature) return;
      existing?.remove();
      const info = page.createElement('span');
      info.className = 'color-fg-muted';
      info.setAttribute(MARKER, key);
      info.setAttribute('data-fractured-closure-signature', signature);
      info.style.marginInlineStart = '0.5em';
      info.append('· Closed');
      if (actor) {
        const profile = page.createElement('a');
        profile.href = actor.endsWith('[bot]') ? '/apps/' + actor.slice(0, -5) : '/' + actor;
        profile.textContent = actor;
        info.append(' by ', profile);
      }
      const activity = page.createElement('a');
      activity.href = candidate.path + '?panel=timeline';
      activity.textContent = formatDate(candidate.closedTime);
      activity.setAttribute('aria-label', 'View closure in the activity timeline, ' + activity.textContent);
      info.append(' on ', activity);
      header.append(info);
    }
    return { refresh };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseRoute, closedPull, closureActor, formatDate, fetchActor, createController };
    return;
  }

  if (location.hostname !== 'github.com') return;
  let scheduled = false;
  function queue(refresh = controller.refresh) {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; refresh(); });
  }
  const controller = createController({
    page: document, location, fetchPage: window.fetch.bind(window), schedule: queue,
  });
  const observer = new MutationObserver(() => queue());
  observer.observe(document, { childList: true, subtree: true, characterData: true });
  document.addEventListener('turbo:load', () => queue());
  document.addEventListener('pjax:end', () => queue());
  window.addEventListener('popstate', () => queue());
  queue();
})();
