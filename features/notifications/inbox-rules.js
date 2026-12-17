(() => {
  'use strict';

  const { parsePolicy, matchPolicy } = globalThis.fracturedNotificationPolicy || {};
  const ROWS = '.notifications-list-item, li[data-notification-id], [data-testid="notification-row"], [data-testid="notification-list-item"]';
  const HIDDEN = 'data-fractured-rule-hidden';
  const DRAFT = 'notificationRuleDraft';
  const ACTIVE = 'notificationRuleActive';
  const LEDGER = 'notificationRuleAttempts';
  const LIMIT = 30;
  const RETRY_MS = 5 * 60_000;
  const ACTIONS_PER_MINUTE = 8;

  function parseSubject(href) {
    const url = new URL(href || '/', 'https://github.com');
    if (url.origin !== 'https://github.com' || !url.searchParams.get('notification_referrer_id')) return null;
    const match = /^\/([\w-]+)\/([\w.-]+)\/(issues|pull|discussions|commit|releases|actions|security)\/([\w.-]+)(?:\/|$)/.exec(url.pathname);
    const types = { issues: 'Issue', pull: 'PullRequest', discussions: 'Discussion', commit: 'Commit',
      releases: 'Release', actions: 'CheckSuite', security: 'RepositoryVulnerabilityAlert' };
    if (!match) return null;
    return { url, owner: match[1], repository: match[1] + '/' + match[2], subjectType: types[match[3]] };
  }

  function rowFacts(row) {
    const link = row.querySelector('a[href*="notification_referrer_id="]');
    let subject;
    try { subject = parseSubject(link?.getAttribute('href')); } catch { return null; }
    if (!subject) return null;
    const id = row.getAttribute('data-notification-id') || row.querySelector('input[name="notification_ids[]"]')?.value;
    const time = row.querySelector('relative-time')?.getAttribute('datetime');
    if (!/^(?:\d+|NT_[A-Za-z0-9_-]+)$/.test(id || '') || !Number.isFinite(Date.parse(time))) return null;
    const reason = row.getAttribute('data-notification-reason') || row.querySelector(
      '.notifications-list-item-reason, [data-testid="notification-reason"]',
    )?.textContent?.trim();
    return {
      ...subject, id, time, reason, title: link.textContent.trim(),
      organization: row.getAttribute('data-notification-organization') || subject.owner,
      saved: row.classList?.contains('notification-starred') ||
        Boolean(row.querySelector('.notification-starred, [aria-label="Saved"], [data-state="saved"]')),
    };
  }

  function nativeControl(row, facts, action) {
    const path = action === 'read' ? '/notifications/beta/mark' : '/notifications/beta/archive';
    for (const form of row.querySelectorAll('form[action][method]')) {
      const raw = form.getAttribute('action');
      if (form.getAttribute('method')?.toLowerCase() !== 'post'
        || ![path, 'https://github.com' + path].includes(raw)) continue;
      const ids = [...form.querySelectorAll('input[name="notification_ids[]"]')];
      if (ids.length !== 1 || ids[0].value !== facts.id || form.querySelector('input[name="mark_all"]')) continue;
      const button = form.querySelector('button[type="submit"]');
      if (!button || button.disabled) continue;
      const label = [button.getAttribute('aria-label'), button.getAttribute('title'), button.textContent].join(' ').trim();
      if (action === 'read' && !/\bmark as read\b/i.test(label)) continue;
      return button;
    }
    return null;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { parseSubject, rowFacts, nativeControl };
    return;
  }
  if (!parsePolicy || window.location.origin !== 'https://github.com') return;

  let settings = {};
  let timer;
  let busy = false;
  let generation = 0;
  let item;
  let preview;
  let message;
  const authorCache = new Map();
  let actorWindow = 0;
  let actorRequests = 0;

  function inbox() {
    if (location.pathname.replace(/\/$/, '') !== '/notifications' || document.hidden) return false;
    const query = new URLSearchParams(location.search).get('query') || '';
    return !/(?:^|\s|")is:(?:done|saved)(?=$|\s|")/i.test(query);
  }

  function login() {
    const name = document.querySelector('meta[name="user-login"]')?.content;
    return /^[a-z\d-]+$/i.test(name || '') ? name.toLowerCase() : null;
  }

  function needsActor(policy) {
    return policy.rules.some(rule => rule.enabled &&
      [...rule.conditions, ...rule.exceptions].some(condition => condition.field === 'actor'));
  }

  async function verifiedActor(url) {
    if (!/^#issuecomment-\d+$/.test(url.hash)
      || !/^\/[\w.-]+\/[\w.-]+\/(issues|pull)\/\d+$/.test(url.pathname)) return null;
    const key = url.pathname + url.hash;
    const cached = authorCache.get(key);
    const now = Date.now();
    if (cached?.until > now) return cached.result;
    if (now - actorWindow >= 60_000) {
      actorRequests = 0;
      actorWindow = now;
    }
    if (actorRequests >= ACTIONS_PER_MINUTE) return null;
    actorRequests++;
    if (authorCache.size >= 100) authorCache.delete(authorCache.keys().next().value);
    const result = (async () => {
      try {
        // Drop notification_referrer_id: opening the original URL can mark it read.
        const r = await window.fetch(url.pathname, { credentials: 'same-origin', redirect: 'manual',
          cache: 'no-store', signal: AbortSignal.timeout(8_000) });
        if (!r.ok || r.redirected) return null;
        const page = new DOMParser().parseFromString(await r.text(), 'text/html');
        const author = page.getElementById(url.hash.slice(1))?.querySelector('.timeline-comment-header a.author[href]');
        const link = new URL(author?.getAttribute('href') || '/', url.origin);
        if (link.origin !== url.origin) return null;
        const actor = /^\/([a-z\d-]+(?:\[bot\])?)\/?$/i.exec(decodeURIComponent(link.pathname));
        const app = /^\/apps\/([a-z\d-]+)\/?$/i.exec(link.pathname);
        return actor ? actor[1] : app ? app[1] + '[bot]' : null;
      } catch { return null; }
    })();
    authorCache.set(key, { result, until: Date.now() + RETRY_MS });
    return result;
  }

  function parse(input) {
    try { return parsePolicy(input); } catch { return null; }
  }

  function makeControls() {
    if (item?.isConnected) return;
    const container = document.querySelector('main');
    if (!container) return;
    item = document.createElement('section');
    item.className = 'flash mb-3';
    item.setAttribute('aria-label', 'Fractured notification rules');
    preview = document.createElement('p');
    preview.setAttribute('role', 'status');
    message = document.createElement('p');
    const button = (label, handler) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'btn btn-sm mr-2';
      el.textContent = label;
      el.addEventListener('click', handler);
      item.append(el);
      return el;
    };
    item.append(preview, message);
    button('Enable for new notifications', () => void activate(false));
    button('Enable and apply to existing inbox rows', () => void activate(true));
    button('Turn off rules', async () => {
      await chrome.storage.local.remove(ACTIVE);
      message.textContent = 'Automatic rules are off.';
    });
    container.prepend(item);
  }

  let lastPreview;
  async function activate(existing) {
    const viewer = login();
    if (!lastPreview || !viewer || !inbox() || lastPreview.viewer !== viewer
      || lastPreview.generation !== generation || lastPreview.url !== location.href) return;
    await chrome.storage.local.set({ [ACTIVE]: { policy: lastPreview.draft, viewer, since: Date.now(), existing } });
    message.textContent = existing
      ? 'Rules enabled for existing and new inbox rows.'
      : 'Rules enabled only for new notifications.';
  }

  async function withLock(key, fn) {
    if (!navigator.locks) return;
    await navigator.locks.request(key, { ifAvailable: true }, lock => lock ? fn() : undefined);
  }

  function updatedRow(row, expected) {
    const current = row.isConnected && rowFacts(row);
    return current && current.id === expected.id && current.time === expected.time &&
      current.url.href === expected.url.href && current.title === expected.title &&
      current.reason === expected.reason && current.organization === expected.organization && !current.saved;
  }

  async function scan() {
    if (busy) return;
    if (!inbox()) {
      if (!document.hidden) {
        item?.remove();
        for (const row of document.querySelectorAll('[' + HIDDEN + ']')) row.removeAttribute(HIDDEN);
      }
      return;
    }
    const viewer = login();
    const draft = parse(settings[DRAFT]);
    const config = settings[ACTIVE]?.viewer === viewer && settings[ACTIVE];
    const active = config && parse(config.policy);
    const current = generation;
    const url = location.href;
    const valid = () => current === generation && location.href === url && inbox() && login() === viewer;
    lastPreview = null;
    if (!draft?.rules.length && !active) {
      item?.remove();
      for (const row of document.querySelectorAll('[' + HIDDEN + ']')) {
        row.removeAttribute(HIDDEN);
      }
      return;
    }
    makeControls();
    busy = true;
    try {
      const rows = [];
      for (const row of document.querySelectorAll(ROWS)) {
        if (!valid() || rows.length >= LIMIT) break;
        const facts = rowFacts(row);
        if (!facts) continue;
        if (draft && needsActor(draft) || active && needsActor(active)) facts.actor = await verifiedActor(facts.url);
        if (!valid() || !updatedRow(row, facts)) continue;
        rows.push({ row, facts });
      }
      if (!valid()) return;
      if (draft) {
        const matches = rows.map(({ facts }) => matchPolicy(draft, facts)).filter(Boolean);
        const summary = 'Rule preview: ' + matches.length + ' of ' + rows.length
          + ' loaded inbox rows (' + ['read', 'done', 'hide'].map(action =>
            matches.filter(rule => rule.action === action).length + ' ' + action).join(', ') + '). '
          + (active ? 'Rules are active for this account.' : 'No rules are active for this account.');
        if (preview && preview.textContent !== summary) preview.textContent = summary;
        lastPreview = { generation: current, draft, viewer, url };
      }
      if (!viewer || !active || !Number.isFinite(config.since)) return;
      await withLock('fractured-notification-rules', async () => {
        const live = (await chrome.storage.local.get(ACTIVE))[ACTIVE];
        if (!valid() || JSON.stringify(live) !== JSON.stringify(config)) return;
        const now = Date.now();
        const stored = (await chrome.storage.local.get(LEDGER))[LEDGER];
        const ledger = Array.isArray(stored) ? stored.filter(entry => Array.isArray(entry)
          && typeof entry[0] === 'string' && now - entry[1] < RETRY_MS).slice(-250) : [];
        let count = ledger.filter(entry => now - entry[1] < 60_000).length;
        for (const { row, facts } of rows) {
          if (!valid()) break;
          const rule = (config.existing === true || Date.parse(facts.time) > config.since)
            && updatedRow(row, facts) && matchPolicy(active, facts);
          if (rule?.action === 'hide' && !row.hasAttribute(HIDDEN)) {
            row.setAttribute(HIDDEN, '');
          } else if (rule?.action !== 'hide' && row.hasAttribute(HIDDEN)) {
            row.removeAttribute(HIDDEN);
              }
          if (!rule || rule.action === 'hide' || count >= ACTIONS_PER_MINUTE) continue;
          const control = nativeControl(row, facts, rule.action);
          const key = [viewer, facts.id, facts.time].join(':');
          if (!control || ledger.some(entry => entry[0] === key)) continue;
          count++;
          ledger.push([key, now]);
          await chrome.storage.local.set({ [LEDGER]: ledger });
          if (!valid() || !updatedRow(row, facts) || !control.isConnected) break;
          control.click();
        }
      });
    } finally {
      busy = false;
    }
  }

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void scan().catch(() => {}), 400);
  };
  async function reload() {
    const request = ++generation;
    const next = await chrome.storage.local.get([DRAFT, ACTIVE]);
    if (request !== generation) return;
    settings = next;
    for (const row of document.querySelectorAll('[' + HIDDEN + ']')) {
      row.removeAttribute(HIDDEN);
    }
    schedule();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[DRAFT] || changes[ACTIVE])) void reload().catch(() => {});
  });
  for (const event of ['turbo:load', 'pjax:end', 'visibilitychange']) document.addEventListener(event, schedule);
  new MutationObserver(() => { if (!busy && inbox()) schedule(); }).observe(document, { childList: true, subtree: true });
  setInterval(schedule, 60_000);
  void reload().catch(() => {});
})();
