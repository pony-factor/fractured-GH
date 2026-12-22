const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../features/notifications/organization.js'), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));
const response = (unread) => ({ ok: true, text: async () => unread ? 'unread' : 'empty' });
const unreadAttribute = 'data-fractured-github-organization-unread';

async function startFeature(fetch, { notificationsPage = false, dotColor = '', nativeClass = 'native-inbox-button' } = {}) {
  let settings = {
    organizationNotificationInboxesEnabled: true,
    notificationOrganizations: ['Acme'],
    notificationDotColor: dotColor,
  };
  const controls = [];
  const styles = new Map();
  const events = {};
  const timers = new Map();
  const warnings = [];
  let timerId = 0;
  let now = 0;
  const navigator = { onLine: true };
  let requests = 0;
  class Anchor {
    constructor() { this.style = {}; this.attributes = new Map(); }
    setAttribute(key, value) { this.attributes.set(key, value); }
    getAttribute(key) { return this.attributes.get(key); }
    hasAttribute(key) { return this.attributes.has(key); }
    replaceChildren(...children) { this.children = children; }
    append(child) { this.children.push(child); }
    remove() { controls.splice(controls.indexOf(this), 1); }
  }
  const documentFixture = {
    hidden: false,
    documentElement: {
      append(style) {
        styles.set(style.id, style);
        style.remove = () => styles.delete(style.id);
      },
    },
    getElementById: (id) => styles.get(id),
    querySelectorAll: () => [...controls],
    querySelector(selector) {
      if (!notificationsPage) return defaultControl;
      if (selector.includes('svg.octicon-inbox')) return defaultControl;
      if (selector === 'header[role="banner"] a[href="/notifications"]') return breadcrumb;
      return null;
    },
    createElement: () => new Anchor(),
    addEventListener: (name, callback) => { events[name] = callback; },
  };
  const defaultControl = new Anchor();
  defaultControl.className = nativeClass;
  defaultControl.parentNode = { insertBefore(control) { control.parentNode = this; controls.push(control); } };
  const breadcrumb = new Anchor();
  breadcrumb.className = 'breadcrumb-link';
  breadcrumb.parentNode = defaultControl.parentNode;
  vm.runInNewContext(source, {
    chrome: { storage: {
      local: { get: async () => settings },
      onChanged: { addListener: (callback) => { events.storage = callback; } },
    } },
    window: {
      location: { origin: 'https://github.com' },
      fetch: (...args) => { requests++; return fetch(...args); },
      addEventListener: (name, callback) => { events[name] = callback; },
      setTimeout: (callback, delay) => { timers.set(++timerId, { callback, delay }); return timerId; },
      clearTimeout: (id) => timers.delete(id),
      setInterval: (callback) => { events.poll = callback; },
    },
    document: documentFixture,
    URL, AbortController, HTMLAnchorElement: Anchor, navigator,
    Date: { now: () => now },
    MutationObserver: class { observe() {} },
    DOMParser: class {
      parseFromString(markup) { return { querySelector: () => markup === 'unread' ? {} : null }; }
    },
    console: { warn: (...args) => warnings.push(args), error: (...args) => warnings.push(args) },
  });
  await settle();
  return {
    controls, events, timers, warnings, styles,
    get requests() { return requests; },
    navigator,
    get document() { return documentFixture; },
    advance(ms) { now += ms; },
    async poll() { events.poll(); await settle(); },
    async change(values) {
      settings = { ...settings, ...values };
      const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }]));
      events.storage(changes, 'local');
      await settle();
    },
  };
}

test('failed polls preserve unread badges, stay quiet, and recover on the next poll', async () => {
  let mode = 'unread';
  const feature = await startFeature(async () => {
    if (mode === 'network') throw new TypeError('Failed to fetch');
    if (mode === 'http') return { ok: false, status: 503 };
    if (mode === 'body') return { ok: true, text: async () => { throw new TypeError('Failed to fetch'); } };
    return response(mode === 'unread');
  });
  assert.equal(feature.controls.length, 1);
  const unreadControl = feature.controls[0];
  assert.equal(unreadControl.hasAttribute(unreadAttribute), true);
  assert.equal(unreadControl.children.length, 2);
  for (mode of ['network', 'http', 'body']) {
    feature.advance(300_000);
    await feature.poll();
    assert.equal(feature.controls.length, 1);
    assert.equal(feature.controls[0], unreadControl);
    assert.equal(feature.timers.size, 0);
  }
  assert.deepEqual(feature.warnings, []);
  mode = 'empty';
  feature.advance(300_000);
  await feature.poll();
  assert.equal(feature.controls.length, 1);
  assert.equal(feature.controls[0].hasAttribute(unreadAttribute), false);
  assert.equal(feature.controls[0].children.length, 1);
});

test('an initial network failure still shows organization logos without unread dots', async () => {
  const feature = await startFeature(async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(feature.controls.length, 1);
  assert.equal(feature.controls[0].hasAttribute(unreadAttribute), false);
  assert.deepEqual(feature.warnings, []);
});

test('shows every organization in settings order and dots only those with unread items', async () => {
  const feature = await startFeature(
    async (url) => response(url.searchParams.get('query') === 'org:Other is:unread'),
    { nativeClass: 'native-inbox-button AppHeader-notificationIndicator__abc header-action' },
  );
  await feature.change({ notificationOrganizations: ['Acme', 'Other'] });
  assert.deepEqual(feature.controls.map((control) => [
    new URL(control.href).searchParams.get('query'), control.hasAttribute(unreadAttribute),
  ]), [['org:Acme', false], ['org:Other', true]]);
  for (const control of feature.controls) {
    assert.equal(control.className, 'native-inbox-button header-action');
  }
  const dotAttribute = 'data-fractured-github-organization-dot';
  assert.equal(feature.controls[0].children.some((child) => child.hasAttribute(dotAttribute)), false);
  assert.equal(feature.controls[1].children.filter((child) => child.hasAttribute(dotAttribute)).length, 1);
});

test('uses the native inbox button instead of the Notifications breadcrumb', async () => {
  const feature = await startFeature(async () => response(false), { notificationsPage: true });
  assert.equal(feature.controls[0].className, 'native-inbox-button');
});

test('recolors native and organization unread dots without replacing controls or polling', async () => {
  const feature = await startFeature(async () => response(true), { dotColor: '#c045f6' });
  const styleId = 'fractured-notification-dot-color';
  const control = feature.controls[0];
  assert.equal(control.children[1].hasAttribute('data-fractured-github-organization-dot'), true);
  assert.ok(feature.styles.get(styleId).textContent.includes(
    'a[href="/notifications"][class*="notificationIndicator"]::before',
  ));
  assert.match(feature.styles.get(styleId).textContent, /background-color: #c045f6/);

  await feature.change({ notificationDotColor: '#ff5500' });
  assert.match(feature.styles.get(styleId).textContent, /background-color: #ff5500/);
  assert.equal(feature.controls[0], control);
  assert.equal(feature.requests, 1);

  await feature.change({ notificationDotColor: '' });
  assert.equal(feature.styles.has(styleId), false);
  await feature.change({ notificationDotColor: 'red; display: none' });
  assert.equal(feature.styles.has(styleId), false);
});

test('switches between all organization logos and unread-only as notifications change', async () => {
  let otherUnread = true;
  const feature = await startFeature(async (url) => response(otherUnread && url.searchParams.get('query') === 'org:Other is:unread'));
  await feature.change({ notificationOrganizations: ['Acme', 'Other'] });
  assert.equal(feature.controls.length, 2);
  await feature.change({ organizationInboxesUnreadOnly: true });
  assert.deepEqual(feature.controls.map((control) => new URL(control.href).searchParams.get('query')), ['org:Other']);
  otherUnread = false;
  await feature.poll();
  assert.equal(feature.controls.length, 0);
  await feature.change({ organizationInboxesUnreadOnly: false });
  assert.equal(feature.controls.length, 2);
});

test('focus and navigation share the pending poll; timeouts allow retry', async () => {
  let hang = true;
  let signal;
  const feature = await startFeature(async (_url, options) => {
    signal = options.signal;
    if (!hang) return response(true);
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')));
    });
  });
  feature.events.focus();
  feature.events['turbo:load']();
  feature.events['pjax:end']();
  await feature.poll();
  assert.equal(feature.requests, 1);
  [...feature.timers.values()].find(({ delay }) => delay === 15_000).callback();
  await settle();
  assert.equal(signal.aborted, true);
  assert.deepEqual(feature.warnings, []);
  hang = false;
  feature.advance(60_000);
  await feature.poll();
  assert.equal(feature.requests, 2);
  assert.equal(feature.controls.length, 1);
});

test('settings changes supersede pending polls and disabled badges stay removed', async () => {
  const pending = [];
  const feature = await startFeature(() => new Promise((resolve) => pending.push(resolve)));
  await feature.change({ notificationOrganizations: ['Other'] });
  assert.equal(feature.requests, 2);
  pending[1](response(true));
  await settle();
  assert.equal(feature.controls[0].getAttribute('data-fractured-github-organization-notification'), 'Other');
  pending[0](response(true));
  await settle();
  assert.equal(feature.controls.length, 1);
  assert.equal(feature.controls[0].getAttribute('data-fractured-github-organization-notification'), 'Other');
  feature.events.poll();
  await feature.change({ organizationNotificationInboxesEnabled: false });
  assert.equal(feature.controls.length, 0);
  pending[2](response(true));
  await settle();
  assert.equal(feature.controls.length, 0);
});

test('failures back off without losing state and online resumes immediately', async () => {
  let failing = true;
  const feature = await startFeature(async () => {
    if (failing) throw new TypeError('Failed to fetch');
    return response(true);
  });
  assert.equal(feature.requests, 1);
  await feature.poll();
  assert.equal(feature.requests, 1);
  feature.advance(60_000);
  await feature.poll();
  assert.equal(feature.requests, 2);
  feature.advance(60_000);
  await feature.poll();
  assert.equal(feature.requests, 2);
  failing = false;
  feature.events.online();
  await settle();
  assert.equal(feature.requests, 3);
  assert.equal(feature.controls.length, 1);
  assert.deepEqual(feature.warnings, []);
});

test('offline and hidden tabs do not poll until connection or visibility resumes', async () => {
  const feature = await startFeature(async () => response(true));
  assert.equal(feature.requests, 1);
  feature.navigator.onLine = false;
  await feature.poll();
  assert.equal(feature.requests, 1);
  feature.navigator.onLine = true;
  feature.document.hidden = true;
  await feature.poll();
  assert.equal(feature.requests, 1);
  feature.document.hidden = false;
  feature.events.visibilitychange();
  await settle();
  assert.equal(feature.requests, 2);
});
