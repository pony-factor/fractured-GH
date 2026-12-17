(() => {
  'use strict';

  const ATTRIBUTE = 'data-fractured-inbox-filter-pending';
  const ROWS = '.js-notifications-list :is(.notifications-list-item, li[data-notification-id], [data-testid="notification-row"], [data-testid="notification-list-item"])';
  const REPO = '.notifications-list-item-repository, .notification-list-item-repository, [data-testid="notification-repository"]';
  const LIST = '.js-notifications-list';
  const TIMEOUT = 3200;

  function filter(url) {
    if (url?.hostname !== 'github.com' || !/^\/notifications\/?$/.test(url.pathname)) return null;
    const query = url.searchParams.get('query')?.trim().replace(/\s+/g, ' ') ?? '';
    const terms = [...query.matchAll(/(?:^|\s)(org|repo):"?(\S+?)"?(?=\s|$)/gi)]
      .filter(([, kind, value]) => kind.toLowerCase() === 'org'
        ? /^[\w-]+$/.test(value) : /^[\w-]+\/[\w.-]+$/.test(value))
      .map(([, kind, value]) => [kind.toLowerCase(), value.toLowerCase()]);
    return { key: query.toLowerCase(), scope: terms.map(term => term.join(':')).sort().join(' '), terms };
  }

  function repository(row) {
    const label = row.querySelector(REPO)?.textContent.trim().match(/^([\w-]+\/[\w.-]+)(?:\s|$)/);
    if (label) return label[1].toLowerCase();
    for (const link of row.querySelectorAll('a[href]')) {
      let value;
      try { value = new URL(link.getAttribute('href'), 'https://github.com/'); } catch { continue; }
      if (value.hostname !== 'github.com') continue;
      const organization = /^\/orgs\/([\w-]+)\/discussions\//.exec(value.pathname);
      if (organization) return organization[1].toLowerCase();
      const item = /^\/([\w-]+\/[\w.-]+)\/(?:issues|pull|discussions|commit|actions|releases|security)\//.exec(value.pathname);
      if (item) return item[1].toLowerCase();
    }
    return null;
  }

  function matchesRows(rows, target) {
    if (!target.terms.length) return true;
    return rows.every(row => {
      const repo = repository(row);
      return repo && target.terms.every(([kind, value]) =>
        kind === 'repo' ? repo === value : repo.split('/')[0] === value);
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filter, matchesRows, repository };
    return;
  }

  const parse = href => {
    try { return filter(new URL(href, window.location.href)); } catch { return null; }
  };
  const current = () => parse(window.location.href);
  let settled = current();
  let pending = null;
  let status = null;
  const observer = new MutationObserver(() => requestCheck());

  function finish(state, update = true) {
    if (pending !== state) return;
    pending = null;
    if (update) settled = current();
    window.clearTimeout(state.timeout);
    if (state.frame) window.cancelAnimationFrame(state.frame);
    observer.disconnect();
    document.documentElement?.removeAttribute(ATTRIBUTE);
    status?.remove();
    status = null;
  }

  function check(state) {
    if (pending !== state) return;
    state.frame = 0;
    const root = document.documentElement;
    if (!root || current()?.key !== state.target.key || root.hasAttribute('data-turbo-preview')) return;
    const rows = [...document.querySelectorAll(ROWS)];
    const list = document.querySelector(LIST);
    // A URL change alone is not a new result. SPA previews may leave the old
    // list in place even when it happens to match the newly selected scope.
    const replaced = rows.length
      ? rows.every(row => !state.previous.has(row))
      : Boolean(state.previousList && state.previousList !== list);
    if (state.boot) {
      if (document.readyState === 'loading') return;
    } else if (!replaced && !(state.committed && !state.previous.size && !rows.length)) return;
    // Unknown or out-of-scope rows stay hidden until GitHub supplies matching
    // content; if the markup cannot be recognized the timeout restores native UI.
    if (!rows.length && !state.committed && !(state.boot && document.readyState === 'complete')) return;
    if (matchesRows(rows, state.target)) finish(state);
  }

  function requestCheck() {
    if (!pending) return;
    if (!pending.caching && !status?.isConnected && document.body) {
      status = document.createElement('span');
      status.className = 'fractured-inbox-filter-status';
      status.setAttribute('role', 'status');
      document.body.append(status);
      status.textContent = 'Loading filtered notifications…';
    }
    if (!pending.frame) {
      const state = pending;
      state.frame = window.requestAnimationFrame(() => check(state));
    }
  }

  function begin(target, boot = false) {
    if (!target) { if (pending) finish(pending); return; }
    if (!boot && target.key === pending?.target.key) return;
    if (!boot && !pending && target.scope === settled?.scope) { settled = target; return; }
    if (!boot && !target.scope && !settled?.scope && !pending?.target.scope) return;
    if (pending) finish(pending, false);
    const root = document.documentElement;
    if (!root) return;
    const state = { target, boot, previous: new Set(document.querySelectorAll(ROWS)),
      previousList: document.querySelector(LIST), frame: 0, committed: false };
    pending = state;
    state.timeout = window.setTimeout(() => finish(state), TIMEOUT);
    root.setAttribute(ATTRIBUTE, '');
    observer.observe(root, { childList: true, subtree: true });
    requestCheck();
  }

  function navigationCommitted(event) {
    const actual = current();
    if (!pending) {
      if (!actual || actual.scope === settled?.scope) { settled = actual; return; }
      // A navigation source that did not announce before-visit has already
      // rendered. Record its scope; don't mask results after they were painted.
      settled = actual;
      return;
    }
    if (!actual) { finish(pending); return; }
    if (actual.key !== pending.target.key || document.documentElement?.hasAttribute('data-turbo-preview')) return;
    if (event.type === 'turbo:frame-load' && event.target instanceof Element &&
        !event.target.matches(LIST) && !event.target.querySelector(LIST)) return;
    pending.committed = true;
    requestCheck();
  }

  document.addEventListener('click', event => {
    if (event.button !== 0 || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.('a[href]');
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    const target = parse(link.href);
    if (target) begin(target);
  }, true);
  document.addEventListener('submit', event => {
    const form = event.target;
    try {
      const action = new URL(form.action, window.location.href);
      if ((form.method || 'get').toLowerCase() !== 'get' || !parse(action)) return;
      const query = new FormData(form, event.submitter).get('query');
      if (typeof query !== 'string') return;
      action.searchParams.set('query', query);
      begin(filter(action));
    } catch { /* Not a recognized native filter form. */ }
  }, true);
  for (const name of ['turbo:before-visit', 'turbo:visit']) document.addEventListener(name, event => {
    // The latest capture-phase click or history change wins over a late visit event.
    if (event.detail?.url && (!pending || parse(event.detail.url)?.key === pending.target.key))
      begin(parse(event.detail.url));
  });
  for (const name of ['turbo:render', 'turbo:load', 'turbo:frame-load', 'pjax:end', 'DOMContentLoaded'])
    document.addEventListener(name, navigationCommitted);
  document.addEventListener('turbo:fetch-request-error', event => {
    const url = event.detail?.request?.url ?? event.detail?.request?.location;
    if (pending && url && parse(url)?.key === pending.target.key) finish(pending);
  });
  document.addEventListener('turbo:before-cache', () => {
    // Turbo caches the body; the mask is on the persistent document root.
    // Leave it armed while removing the transient announcement from the snapshot.
    if (pending) pending.caching = true;
    status?.remove();
  });
  document.addEventListener('turbo:before-render', () => {
    if (pending) {
      pending.caching = false;
      document.documentElement?.setAttribute(ATTRIBUTE, '');
      requestCheck();
    }
  });
  window.addEventListener('popstate', () => begin(current()), true);
  window.addEventListener('pagehide', () => { if (pending) finish(pending); });

  if (settled?.scope) {
    if (document.documentElement) begin(settled, true);
    else {
      const first = new MutationObserver(() => {
        if (!document.documentElement) return;
        first.disconnect();
        begin(settled, true);
      });
      first.observe(document, { childList: true });
    }
  }
})();
