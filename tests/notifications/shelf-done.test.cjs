const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../features/notifications/shelf-done.js'), 'utf8');

function fixture(fetch, { ids = ['NT_visible'], inboxForms = [] } = {}) {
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
    ids,
    token: 'shelf-token',
    isConnected: true,
    matches: (selector) => selector.startsWith('#notification-shelf form') && selector.includes('[data-status="archived"]'),
    closest: (selector) => selector === '#notification-shelf' ? shelf : { dataset: { notificationId: 'NT_visible' } },
    setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: (key) => attrs.delete(key),
  };
  vm.runInNewContext(source, {
    window: {
      location,
      fetch(url, options) {
        requests.push([url, options]);
        return options.method === 'POST' ? fetch() : Promise.resolve({ ok: true, text: async () => '' });
      },
    },
    document: {
      addEventListener(name, listener, options) {
        assert.equal(name, 'submit');
        assert.equal(options.capture, true);
        submit = listener;
      },
      createElement: () => ({ setAttribute() {} }),
    },
    DOMParser: class {
      parseFromString() { return { querySelectorAll: () => inboxForms }; }
    },
    FormData: class {
      constructor(target) {
        this.fields = new Map(target ? [
          ['notification_ids[]', target.ids], ['authenticity_token', [target.token]],
        ] : []);
      }
      getAll(key) { return this.fields.get(key) ?? []; }
      get(key) { return this.getAll(key)[0] ?? null; }
      set(key, value) { this.fields.set(key, [value]); }
      append(key, value) { this.fields.set(key, [...this.getAll(key), value]); }
    },
    URL, AbortSignal,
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
  await new Promise((settle) => setImmediate(settle));
  assert.equal(feature.requests.length, 2);
  const [, [url, options]] = feature.requests;
  assert.equal(url, '/notifications/beta/archive');
  assert.equal(options.method, 'POST');
  assert.deepEqual(options.body.getAll('notification_ids[]'), ['NT_visible']);
  assert.equal(options.body.get('authenticity_token'), 'shelf-token');
  assert.equal(feature.attrs.get('aria-busy'), 'true');
  assert.deepEqual(feature.navigations, []);
  resolve({ ok: true });
  await promise;
  assert.deepEqual(feature.navigations, ['https://github.com/notifications?query=org%3Aacme']);
});

test('archives with the matching inbox form and the inbox referrer', async () => {
  const feature = fixture(async () => ({ ok: true }), { inboxForms: [
    { ids: ['NT_other'], token: 'other-token' },
    { ids: ['NT_visible', 'NT_other'], token: 'bulk-token' },
    { ids: ['NT_visible'], token: 'inbox-token' },
  ] });
  await feature.trigger().promise;
  const [[inbox, getOptions], [, postOptions]] = feature.requests;
  assert.equal(inbox, 'https://github.com/notifications?query=org%3Aacme');
  assert.equal(getOptions.cache, 'no-store');
  assert.equal(postOptions.referrer, inbox);
  assert.equal(postOptions.body.get('authenticity_token'), 'inbox-token');
  assert.deepEqual(postOptions.body.getAll('notification_ids[]'), ['NT_visible']);
});

test('keeps the detail open on failure and lets the user retry', async () => {
  const feature = fixture(async () => ({ ok: false }));
  await feature.trigger().promise;
  assert.deepEqual(feature.navigations, []);
  assert.equal(feature.alerts.length, 1);
  assert.equal(feature.attrs.has('aria-busy'), false);
  await feature.trigger().promise;
  assert.equal(feature.requests.filter(([, options]) => options.method === 'POST').length, 2);
  assert.equal(feature.alerts.length, 1);
});

test('leaves inbox actions and mismatched shelf forms to GitHub', async () => {
  const feature = fixture(async () => ({ ok: true }), { ids: ['NT_other'] });
  const unrelated = feature.trigger({ matches: () => false });
  const mismatch = feature.trigger();
  await Promise.all([unrelated.promise, mismatch.promise]);
  assert.equal(unrelated.event.prevented, undefined);
  assert.equal(mismatch.event.prevented, undefined);
  assert.deepEqual(feature.requests, []);
});
