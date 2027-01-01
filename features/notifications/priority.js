(() => {
  'use strict';

  const SETTINGS = { priorityPullRequests: [], priorityInboxAccounts: [] };
  const ORIGIN = 'https://github.com';
  const ROW_SELECTOR = '.notifications-list-item, li[data-notification-id], [data-testid="notification-row"], [data-testid="notification-list-item"]';
  const LINK_SELECTOR = 'a[href*="notification_referrer_id="]';

  function githubUrl(value) {
    try {
      const url = new URL(value, ORIGIN);
      return url.origin === ORIGIN && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function normalizePull(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    const shorthand = /^([\w-]+)\/([\w.-]+)#([1-9]\d*)$/.exec(text);
    const url = githubUrl(shorthand ? '/' + shorthand[1] + '/' + shorthand[2] + '/pull/' + shorthand[3] : text);
    return url && /^\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*(?:\/|$)/.test(url.pathname)
      ? url.pathname.split('/').slice(1, 5).join('/').toLowerCase() : '';
  }

  function normalizeAccount(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    let account = text.replace(/^@/, '');
    if (/^https?:\/\//i.test(text)) {
      const url = githubUrl(text);
      if (!url) return '';
      const match = /^\/(apps\/)?([^/]+)\/?$/.exec(url.pathname);
      if (!match) return '';
      try { account = decodeURIComponent(match[2]) + (match[1] ? '[bot]' : ''); }
      catch { return ''; }
    }
    return /^[a-z0-9][a-z0-9-]*(?:\[bot\])?$/i.test(account) ? account.toLowerCase() : '';
  }

  function normalizeList(values, normalize) {
    return [...new Set((Array.isArray(values) ? values : []).map(normalize).filter(Boolean))];
  }

  function preferences(settings = {}) {
    return {
      pulls: new Set(normalizeList(settings.priorityPullRequests, normalizePull)),
      accounts: new Set(normalizeList(settings.priorityInboxAccounts, normalizeAccount)),
    };
  }

  function notificationLink(row) {
    const url = githubUrl(row.querySelector(LINK_SELECTOR)?.getAttribute('href') || '');
    return url?.searchParams.get('notification_referrer_id') ? url : null;
  }

  function matches(row, priority) {
    if (!priority) return false;
    if (priority.pulls.size && priority.pulls.has(normalizePull(notificationLink(row)?.href))) return true;
    if (!priority.accounts.size) return false;
    // GitHub's avatar stack identifies visible participants, not the most
    // recent actor. Never infer identities from labels, titles, or +N.
    return [...row.querySelectorAll('.AvatarStack-body a[href]')].some(link => {
      const url = githubUrl(link.getAttribute('href'));
      const account = normalizeAccount(url?.href);
      return account && (priority.accounts.has(account)
        || (account.endsWith('[bot]') && priority.accounts.has(account.slice(0, -5))));
    });
  }

  function alertFor(row, priority) {
    if (!matches(row, priority)) return null;
    const id = row.getAttribute('data-notification-id')
      || row.querySelector('input[name="notification_ids[]"]')?.value;
    const timestamp = row.querySelector('relative-time')?.getAttribute('datetime');
    const url = notificationLink(row);
    if (!/^(?:\d+|NT_[A-Za-z0-9_-]+)$/.test(id || '') || !timestamp
      || !Number.isFinite(Date.parse(timestamp)) || !url
      || !url.searchParams.has('notification_referrer_id')
      || !/^\/[\w-]+\/[\w.-]+\//.test(url.pathname)) return null;
    const title = row.querySelector(LINK_SELECTOR)?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 200);
    // Visiting the notification referrer can mark a thread read. The alert
    // links directly to the GitHub item, with no referrer or query.
    return { key: id + ':' + new Date(timestamp).toISOString(), href: url.origin + url.pathname + url.hash,
      title: title || url.pathname.replace(/^\//, '') };
  }

  function newAlerts(rows, priority, seen, limit = 5) {
    const alerts = [];
    const known = new Set(seen);
    for (const row of rows) {
      const item = alertFor(row, priority);
      if (!item || known.has(item.key)) continue;
      known.add(item.key);
      alerts.push(item);
      if (alerts.length >= limit) break;
    }
    return alerts;
  }

  const api = { SETTINGS, ROW_SELECTOR, normalizePull, normalizeAccount, normalizeList, preferences, matches, alertFor, newAlerts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.fracturedPriorityNotifications = api;
})();
