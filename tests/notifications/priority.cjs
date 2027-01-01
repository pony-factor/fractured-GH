const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePull, normalizeAccount, preferences, matches, alertFor, newAlerts } = require('../../features/notifications/priority.js');
const { hasVisibleUnread } = require('../../features/notifications/main-inbox.js');

function row(path, participants = [], { id = 'NT_example', time = '2026-12-25T12:00:00Z' } = {}) {
  return {
    getAttribute: key => key === 'data-notification-id' ? id : null,
    querySelector(selector) {
      if (selector === 'relative-time') return { getAttribute: () => time };
      if (selector.includes('notification_referrer_id=')) return { getAttribute: () => path, textContent: 'Fixture notification' };
      if (selector.includes('repository')) return { textContent: 'owner/repo' };
      return null;
    },
    querySelectorAll(selector) {
      return selector === '.AvatarStack-body a[href]' ? participants.map(href => ({ getAttribute: () => href })) : [];
    },
  };
}

test('normalizes exact PR and account settings from GitHub URLs or shorthand', () => {
  assert.equal(normalizePull('Owner/Repo#123'), 'owner/repo/pull/123');
  assert.equal(normalizePull('https://github.com/Owner/Repo/pull/123/changes#diff-1'), 'owner/repo/pull/123');
  assert.equal(normalizePull('owner/repo/pull/123'), 'owner/repo/pull/123');
  assert.equal(normalizePull('https://github.com.evil/Owner/Repo/pull/123'), '');
  assert.equal(normalizePull('https://github.com/Owner/Repo/issues/123'), '');
  assert.equal(normalizePull('Owner/Repo#0'), '');
  assert.equal(normalizeAccount('@Alice'), 'alice');
  assert.equal(normalizeAccount('https://github.com/apps/Build-Bot'), 'build-bot[bot]');
  assert.equal(normalizeAccount('https://github.com/Build-Bot%5Bbot%5D'), 'build-bot[bot]');
  assert.equal(normalizeAccount('https://github.com.evil/Alice'), '');
  assert.equal(normalizeAccount('https://github.com/owner/repo'), '');
  assert.equal(preferences({ priorityPullRequests: ['Owner/Repo#123', 'owner/repo/pull/123'] }).pulls.size, 1);
});

test('exact PR priority matches notifications from excluded or muted owners, but not nearby IDs or issues', () => {
  const priority = preferences({ priorityPullRequests: ['owner/repo#12'] });
  const notice = '?notification_referrer_id=NT_example';
  assert.equal(matches(row('/Owner/Repo/pull/12/changes/abcdef' + notice, ['/apps/bot']), priority), true);
  assert.equal(matches(row('/owner/repo/pull/123' + notice), priority), false);
  assert.equal(matches(row('/owner/other/pull/12' + notice), priority), false);
  assert.equal(matches(row('/owner/repo/issues/12' + notice), priority), false);
  assert.equal(matches(row('https://unrelated.example/owner/repo/pull/12' + notice), priority), false);
  assert.equal(matches(row('/owner/repo/pull/12'), priority), false);
});

test('matches visible user participants, not arbitrary repository text or other accounts', () => {
  const priority = preferences({ priorityInboxAccounts: ['@Alice', 'build'] });
  const path = '/owner/repo/issues/12?notification_referrer_id=NT_example';
  assert.equal(matches(row(path, ['/Bob', '/Alice']), priority), true);
  assert.equal(matches(row(path, ['/apps/build']), priority), true);
  assert.equal(matches(row(path, ['/Alice/repo', '/Bob']), priority), false);
  assert.equal(matches(row(path, ['https://elsewhere.example/Alice', '/alice-other']), priority), false);
});

test('an unread priority row prevents the filtered inbox indicator being suppressed', async () => {
  const priority = preferences({ priorityPullRequests: ['owner/repo#12'] });
  const rows = [row('/owner/repo/pull/12?notification_referrer_id=NT_12')];
  const data = {
    origin: 'https://github.com',
    fetchPage: async () => ({ ok: true, text: async () => '' }),
    parsePage: () => ({ querySelectorAll: () => rows, querySelector: () => null }),
  };
  assert.equal(await hasVisibleUnread(new Set(['owner']), data), false);
  assert.equal(await hasVisibleUnread(new Set(['owner']), { ...data, isPriority: item => matches(item, priority) }), true);
});

test('alert keeps safe item link, deduplicates updates, and rejects unknown notification identity', () => {
  const priority = preferences({ priorityInboxAccounts: ['alice'] });
  const path = '/owner/repo/issues/12?notification_referrer_id=NT_example&notifications_query=is%3Aunread#issuecomment-9';
  const first = row(path, ['/alice']);
  const item = alertFor(first, priority);
  assert.equal(item.href, 'https://github.com/owner/repo/issues/12#issuecomment-9');
  assert.equal(item.title, 'Fixture notification');
  assert.equal(newAlerts([first, first], priority, []).length, 1);
  assert.equal(newAlerts([first], priority, [item.key]).length, 0);
  assert.equal(newAlerts([row(path, ['/alice'], { time: '2026-12-25T12:01:00Z' })], priority, [item.key]).length, 1);
  assert.equal(alertFor(row(path, ['/alice'], { id: 'all' }), priority), null);
  assert.equal(alertFor(row(path, ['/alice'], { time: 'invalid' }), priority), null);
  assert.equal(alertFor(row('https://other.example' + path, ['/alice']), priority), null);
});

test('polling renders only unseen matches on the active GitHub page without modifying notifications', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const api = require('../../features/notifications/priority.js');
  const script = fs.readFileSync(require.resolve('../../features/notifications/priority-popup.js'), 'utf8');
  const priority = { priorityPullRequests: ['owner/repo#12'], priorityInboxAccounts: ['alice'] };
  const store = { ...priority };
  const calls = [];
  let clock = 10000;
  let account = 'viewer';
  let focus = true;
  let responseAccount = account;
  let rows = [
    row('/owner/repo/pull/12?notification_referrer_id=NT_12', ['/bot'], { id: '12' }),
    row('/owner/repo/issues/13?notification_referrer_id=NT_13', ['/alice'], { id: '13' }),
    row('/owner/repo/pull/14?notification_referrer_id=NT_14', ['/bot'], { id: '14' }),
  ];
  function node(tag) {
    return {
      tag, dataset: {}, children: [], style: {}, events: {},
      append(...items) { for (const item of items) { item.parent = this; this.children.push(item); } },
      setAttribute() {},
      addEventListener(event, handler) { this.events[event] = handler; },
      remove() { this.parent.children = this.parent.children.filter(element => element !== this); },
      querySelector(selector) { return this.children.find(element => element.tag === selector); },
    };
  }
  async function runTab() {
    const body = node('body');
    let poll;
    let change;
    const document = {
      body, hidden: false, hasFocus: () => focus,
      createElement: node,
      querySelector: selector => selector === 'meta[name="user-login"]' ? { content: account } : null,
      getElementById: id => body.children.find(element => element.id === id),
      addEventListener() {},
    };
    vm.runInNewContext(script, {
      fracturedPriorityNotifications: api,
      document,
      window: {
        location: new URL('https://github.com/fixture'),
        addEventListener() {}, setInterval(callback) { poll = callback; },
        async fetch(url, options) {
          calls.push([url.href, options]);
          return { ok: true, url: url.href, text: async () => '' };
        },
      },
      navigator: { onLine: true, locks: { request: async (_name, _options, callback) => callback({}) } },
      DOMParser: class {
        parseFromString() {
          return { querySelectorAll: () => rows, querySelector: selector =>
            selector === 'meta[name="user-login"]' ? { content: responseAccount } : null };
        }
      },
      chrome: { storage: {
        local: {
          get: async keys => typeof keys === 'string' ? { [keys]: store[keys] } : { ...keys, ...store },
          set: async settings => Object.assign(store, settings),
        },
        onChanged: { addListener: callback => { change = callback; } },
      } },
      URL, AbortSignal, Date: { now: () => clock },
    });
    await new Promise(resolve => setImmediate(resolve));
    return {
      body, panel: () => body.children[0], titles: () => body.children[0]?.querySelector('ul').children.map(item => item.children[0].href),
      async refresh() { clock += 10000; poll(); await new Promise(resolve => setImmediate(resolve)); },
      async settingsChanged() { change({ priorityInboxAccounts: {} }, 'local'); await new Promise(resolve => setImmediate(resolve)); },
    };
  }
  const tab = await runTab();
  assert.deepEqual(tab.titles(), ['https://github.com/owner/repo/pull/12', 'https://github.com/owner/repo/issues/13']);
  assert.equal(store['fracturedPrioritySeen:viewer'].length, 2);
  const next = await runTab();
  assert.equal(next.panel(), undefined);
  tab.panel().children[0].children[1].events.click();
  assert.equal(tab.panel(), undefined);
  await tab.refresh();
  assert.equal(tab.panel(), undefined);
  rows = [row('/owner/repo/pull/12?notification_referrer_id=NT_12', ['/bot'], { id: '12', time: '2026-12-25T12:01:00Z' })];
  focus = false;
  await next.refresh();
  assert.equal(next.panel(), undefined);
  focus = true;
  await next.refresh();
  assert.equal(next.titles().length, 1);
  account = 'other';
  await next.refresh(); // Response still belongs to viewer; no cross-account alerts.
  assert.equal(next.panel(), undefined);
  assert.equal(store['fracturedPrioritySeen:other'], undefined);
  responseAccount = account;
  await next.refresh();
  assert.equal(next.titles().length, 1);
  assert.equal(store['fracturedPrioritySeen:other'].length, 1);
  store.priorityPullRequests = [];
  store.priorityInboxAccounts = [];
  await next.settingsChanged();
  assert.equal(next.panel(), undefined);
  assert.ok(calls.every(([url, options]) => url === 'https://github.com/notifications?query=is%3Aunread' && !options.method));
});
