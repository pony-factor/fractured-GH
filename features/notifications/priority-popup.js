(() => {
  'use strict';

  const api = globalThis.fracturedPriorityNotifications;
  const INTERVAL = 60_000;
  const MAX_PAGES = 10;
  const MAX_SEEN = 2_000;
  const PANEL_ID = 'fractured-priority-notifications';
  let polling = false;
  let generation = 0;
  let lastCheck = 0;

  function viewer(page = document) {
    return api.normalizeAccount(page.querySelector('meta[name="user-login"]')?.content);
  }

  function active(account, epoch) {
    return epoch === generation && !document.hidden && document.hasFocus()
      && viewer() === account && window.location.origin === 'https://github.com'
      && Boolean(document.body);
  }

  function nextPage(page, current) {
    const href = page.querySelector('a[rel="next"], .pagination a[href*="after="], a[aria-label="Next"][href*="after="]')?.getAttribute('href');
    if (!href) return null;
    const next = new URL(href, current);
    return next.origin === current.origin && next.pathname === '/notifications'
      && next.searchParams.get('query') === 'is:unread' && next.searchParams.has('after') ? next : null;
  }

  async function unreadRows(account, epoch) {
    let url = new URL('/notifications?query=is%3Aunread', window.location.origin);
    const visited = new Set();
    const rows = [];
    while (url && visited.size < MAX_PAGES && !visited.has(url.href)) {
      if (!active(account, epoch)) return [];
      visited.add(url.href);
      const response = await window.fetch(url, {
        credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
        headers: { Accept: 'text/html', 'X-Requested-With': 'XMLHttpRequest' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok || response.redirected || response.url !== url.href) return [];
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (viewer(page) !== account) return [];
      rows.push(...page.querySelectorAll(api.ROW_SELECTOR));
      url = nextPage(page, url);
    }
    return rows;
  }

  function showAlerts(alerts, account) {
    let panel = document.getElementById(PANEL_ID);
    if (panel?.dataset.account !== account) { panel?.remove(); panel = null; }
    if (!panel) {
      panel = document.createElement('section');
      panel.id = PANEL_ID;
      panel.dataset.account = account;
      panel.setAttribute('aria-label', 'Priority GitHub notifications');
      const heading = document.createElement('div');
      heading.className = 'fractured-priority-heading';
      const title = document.createElement('strong');
      title.textContent = 'Priority notifications';
      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'btn btn-sm';
      dismiss.textContent = 'Dismiss';
      dismiss.addEventListener('click', () => panel.remove());
      heading.append(title, dismiss);
      const list = document.createElement('ul');
      list.setAttribute('aria-live', 'polite');
      panel.append(heading, list);
      document.body.append(panel);
    }
    const list = panel.querySelector('ul');
    for (const alert of alerts) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = alert.href;
      link.textContent = alert.title;
      item.append(link);
      list.append(item);
    }
  }

  async function poll() {
    const account = viewer();
    const epoch = generation;
    if (polling || !account || !active(account, epoch) || !navigator.locks
      || navigator.onLine === false || Date.now() - lastCheck < 5_000) return;
    polling = true;
    try {
      const priority = api.preferences(await chrome.storage.local.get(api.SETTINGS));
      if ((!priority.pulls.size && !priority.accounts.size) || !active(account, epoch)) return;

      // Only the focused GitHub tab polls and claims an alert. Web Locks
      // serialize the local storage read/record across tabs of this origin.
      await navigator.locks.request('fractured-priority-notifications', { ifAvailable: true }, async lock => {
        if (!lock || !active(account, epoch)) return;
        lastCheck = Date.now();
        const rows = await unreadRows(account, epoch);
        if (!active(account, epoch)) return;
        const key = 'fracturedPrioritySeen:' + account;
        const stored = (await chrome.storage.local.get(key))[key];
        const seen = Array.isArray(stored) ? stored.filter(value => typeof value === 'string') : [];
        const latest = api.preferences(await chrome.storage.local.get(api.SETTINGS));
        const alerts = api.newAlerts(rows, latest, seen);
        if (!alerts.length || !active(account, epoch)) return;
        showAlerts(alerts, account);
        await chrome.storage.local.set({ [key]: [...seen, ...alerts.map(alert => alert.key)].slice(-MAX_SEEN) });
      });
    } catch {
      // A failed read must not mark anything read or create a false alert.
    } finally { polling = false; }
  }

  function refresh() {
    const panel = document.getElementById(PANEL_ID);
    if (panel && panel.dataset.account !== viewer()) panel.remove();
    void poll();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes.priorityPullRequests || changes.priorityInboxAccounts)) return;
    generation++;
    lastCheck = 0;
    document.getElementById(PANEL_ID)?.remove();
    void poll();
  });
  for (const event of ['DOMContentLoaded', 'turbo:load', 'pjax:end', 'visibilitychange']) {
    document.addEventListener(event, refresh);
  }
  window.addEventListener('focus', refresh);
  window.addEventListener('online', refresh);
  window.setInterval(refresh, INTERVAL);
  refresh();
})();
