const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../features/notifications/shelf-done.js'), 'utf8');

function fixture(fetch, ids = ['NT_visible']) {
  const requests = [];
  const navigations = [];
  const alerts = [];
  let submit;
  const location = {
    origin: 'https://github.com', href: 'https://github.com/acme/project/pull/42',
    assign: (url) => navigations.push(url),
  };
  const shelf = {
    querySelectorAll: () => [{ href: 'https://github.com/notifications?query=org%3Aacme' }],
    querySelector: () => alerts.length ? { remove: () => alerts.pop() } : null,
    append: (alert) => alerts.push(alert),
  };
  const attrs = new Map();
  const form = {
    isConnected: true,
    matches: (selector) => selector.startsWith('#notification-shelf form[data-status="archived"]'),
    closest: (selector) => selector === '#notification-shelf' ? shelf : { dataset: { notificationId: 'NT_visible' } },
    setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: (key) => attrs.delete(key),
  };
  vm.runInNewContext(source, {
    window: { location, fetch: (url, options) => { requests.push([url, options]); return fetch(); } },
    document: {
      addEventListener(name, listener, options) {
        assert.equal(name, 'submit');
        assert.equal(options.capture, true);
        submit = listener;
      },
      createElement: () => ({ setAttribute() {} }),
    },
    FormData: class {
      getAll() { return ids; }
      get() { return 'test-token'; }
    },
    URL, URLSearchParams, AbortSignal,
  });
  return {
    requests, navigations, alerts, attrs, location,
    trigger(target = form) {
      const event = {
        target,
        preventDefault() { this.prevented = true; },
        stopImmediatePropagation() { this.stopped = true; },
      };
      return { event, promise: submit(event) };
    },
  };
}

test('archives the visible shelf notification once and preserves the inbox filter', async () => {
  let resolve;
  const feature = fixture(() => new Promise((complete) => { resolve = complete; }));
  const { event, promise } = feature.trigger();
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
  await feature.trigger().promise;
  assert.equal(feature.requests.length, 1);
  const [[url, options]] = feature.requests;
  assert.equal(url, '/notifications/beta/archive');
  assert.equal(options.method, 'POST');
  assert.deepEqual(options.body.getAll('notification_ids[]'), ['NT_visible']);
  assert.equal(feature.attrs.get('aria-busy'), 'true');
  assert.deepEqual(feature.navigations, []);
  resolve({ ok: true });
  await promise;
  assert.deepEqual(feature.navigations, ['https://github.com/notifications?query=org%3Aacme']);
});

test('keeps the detail open on failure and lets the user retry', async () => {
  const feature = fixture(async () => ({ ok: false }));
  await feature.trigger().promise;
  assert.deepEqual(feature.navigations, []);
  assert.equal(feature.alerts.length, 1);
  assert.equal(feature.attrs.has('aria-busy'), false);
  await feature.trigger().promise;
  assert.equal(feature.requests.length, 2);
  assert.equal(feature.alerts.length, 1);
});

test('leaves inbox actions and mismatched shelf forms to GitHub', async () => {
  const feature = fixture(async () => ({ ok: true }), ['NT_other']);
  const unrelated = feature.trigger({ matches: () => false });
  const mismatch = feature.trigger();
  await Promise.all([unrelated.promise, mismatch.promise]);
  assert.equal(unrelated.event.prevented, undefined);
  assert.equal(mismatch.event.prevented, undefined);
  assert.deepEqual(feature.requests, []);
});
