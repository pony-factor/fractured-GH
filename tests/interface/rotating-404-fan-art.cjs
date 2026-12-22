const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const background = fs.readFileSync(require.resolve('../../background.js'), 'utf8')
  .replaceAll('void applyActionIcon();', '');

test('404 art requests fresh random results and skips repeats and unusable images', async () => {
  const artwork = (id, tags = ['safe', 'artist:example']) => ({
    id,
    tags,
    representations: { large: `https://derpicdn.net/${id}.png` },
  });
  const batches = [
    [artwork(4100000, ['safe']), artwork(4100001, ['artist:example']), artwork(4100002), artwork(4100003)],
    [artwork(4100003), artwork(4100004), artwork(4100005)],
  ];
  const listeners = [];
  const downloads = [];
  const fetch = async (href, options) => {
    const url = new URL(href);
    if (url.hostname === 'derpibooru.org') {
      assert.equal(url.pathname, '/api/v1/json/search/images');
      assert.equal(url.searchParams.get('q'), 'safe, pony, artist:*, -animated');
      assert.equal(url.searchParams.get('sf'), 'random');
      assert.equal(options.cache, 'no-store');
      return Response.json({ images: batches.shift() });
    }
    assert.equal(url.hostname, 'derpicdn.net');
    downloads.push(url.pathname);
    if (url.pathname === '/4100002.png') return new Response(null, { status: 404 });
    return new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/png' } });
  };
  vm.runInNewContext(background, {
    AbortSignal, URL, URLSearchParams, btoa, fetch,
    chrome: { runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener(listener) { listeners.push(listener); } },
    } },
  });
  const request = (excludeId) => new Promise(resolve => {
    const message = { type: 'fractured:load-404-fan-art', excludeId };
    assert.equal(listeners.some(listener => listener(message, {}, resolve)), true);
  });

  const first = await request();
  assert.equal(first.id, 4100003);
  assert.equal(first.artist, 'example');
  assert.equal(first.imageDataUrl, 'data:image/png;base64,AQ==');
  assert.equal((await request(4100004)).id, 4100005);
  assert.deepEqual(downloads, ['/4100002.png', '/4100003.png', '/4100005.png']);
  assert.equal(batches.length, 0);
});

test('404 artwork starts loading in a background tab before its image is decoded', async () => {
  const content = fs.readFileSync(require.resolve('../../features/interface/rotating-404-fan-art.js'), 'utf8');
  const original = { isConnected: true };
  let finishDecode;
  let beginDecode;
  const decoding = new Promise(resolve => { beginDecode = resolve; });
  const panel = { setAttribute() {}, replaceChildren() {} };
  let inserted;
  original.before = node => { inserted = node; };
  original.setAttribute = () => {};
  const document = {
    visibilityState: 'hidden',
    documentElement: { toggleAttribute() {} },
    getElementById: id => id.endsWith('-style') ? {} : null,
    querySelector: () => ({ closest: () => original }),
    createElement: tag => tag === 'section' ? panel : { append() {}, addEventListener() {} },
    addEventListener() {},
  };
  vm.runInNewContext(content, {
    document, location: { href: 'https://github.com/missing' },
    window: { addEventListener() {} },
    MutationObserver: class { observe() {} },
    queueMicrotask,
    setInterval() {},
    Image: class {
      decode() {
        beginDecode();
        return new Promise(resolve => { finishDecode = resolve; });
      }
    },
    chrome: {
      storage: { onChanged: { addListener() {} }, local: { get: async defaults => defaults } },
      runtime: { id: 'test-extension', sendMessage: async () => ({ ok: true, artist: 'Example', imageDataUrl: 'data:image/png;base64,AQ==' }) },
    },
  });

  await decoding;
  assert.equal(inserted, undefined);
  finishDecode();
  await new Promise(setImmediate);
  assert.equal(inserted, panel);
});

function lifecycleFixture() {
  const content = fs.readFileSync(require.resolve('../../features/interface/rotating-404-fan-art.js'), 'utf8');
  const listeners = new Map();
  const warnings = [];
  const nodes = new Map();
  let hidden = false;
  let observerCallback;
  let disconnected = false;
  let storageListener;
  let interval;
  let requests = 0;
  let failure;
  const original = {
    isConnected: true,
    before(node) { nodes.set(node.id, node); },
    setAttribute() { hidden = true; },
    removeAttribute() { hidden = false; },
  };
  const events = {
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name, listener) {
      assert.equal(listeners.get(name), listener);
      listeners.delete(name);
    },
  };
  const document = {
    ...events,
    visibilityState: 'visible',
    documentElement: { toggleAttribute() {}, removeAttribute() {} },
    head: { append(node) { nodes.set(node.id, node); } },
    getElementById: id => nodes.get(id),
    querySelector: selector => selector.startsWith('main a') ? null : { closest: () => original },
    querySelectorAll: () => hidden ? [original] : [],
    createElement() {
      return {
        append() {}, setAttribute() {}, replaceChildren() {}, addEventListener() {},
        remove() { nodes.delete(this.id); },
      };
    },
  };
  const runtime = {
    id: 'test-extension',
    async sendMessage() {
      requests++;
      if (failure) throw failure;
      return { ok: true, artist: 'Example', id: 1, imageDataUrl: 'data:image/png;base64,AQ==' };
    },
  };
  vm.runInNewContext(content, {
    document, location: { href: 'https://github.com/missing' }, window: events,
    MutationObserver: class {
      constructor(callback) { observerCallback = callback; }
      observe() {}
      disconnect() { disconnected = true; }
    },
    queueMicrotask,
    setInterval(callback) { interval = callback; return 1; },
    clearInterval(id) { assert.equal(id, 1); interval = undefined; },
    Image: class { async decode() {} },
    console: { warn(...args) { warnings.push(args); } },
    chrome: {
      runtime,
      storage: {
        local: { get: async defaults => defaults },
        onChanged: {
          addListener(listener) { storageListener = listener; },
          removeListener(listener) { assert.equal(storageListener, listener); storageListener = undefined; },
        },
      },
    },
  });
  return {
    runtime, nodes, warnings, listeners,
    get requests() { return requests; },
    get hidden() { return hidden; },
    get disconnected() { return disconnected; },
    get interval() { return interval; },
    get storageListener() { return storageListener; },
    mutate: () => observerCallback(),
    fail(error) { failure = error; },
  };
}

test('404 artwork restores GitHub and stops observing when its runtime disappears', async () => {
  const fixture = lifecycleFixture();
  await new Promise(setImmediate);
  assert.equal(fixture.requests, 1);
  assert.equal(fixture.hidden, true);
  assert.ok(fixture.interval);
  const tick = fixture.interval;
  fixture.runtime.id = undefined;
  tick();
  assert.equal(fixture.hidden, false);
  assert.equal(fixture.nodes.size, 0);
  assert.equal(fixture.interval, undefined);
  assert.equal(fixture.disconnected, true);
  assert.equal(fixture.listeners.size, 0);
  assert.equal(fixture.storageListener, undefined);
  fixture.mutate();
  tick();
  await new Promise(setImmediate);
  assert.equal(fixture.requests, 1);
  assert.equal(fixture.warnings.length, 0);
});

test('404 artwork handles a context invalidation thrown by sendMessage without warning', async () => {
  const fixture = lifecycleFixture();
  await new Promise(setImmediate);
  fixture.fail(new Error('Extension context invalidated.'));
  fixture.interval();
  await new Promise(setImmediate);
  assert.equal(fixture.requests, 2);
  assert.equal(fixture.hidden, false);
  assert.equal(fixture.disconnected, true);
  assert.equal(fixture.interval, undefined);
  assert.equal(fixture.warnings.length, 0);
});

test('404 artwork still reports ordinary retrieval failures without stopping', async () => {
  const fixture = lifecycleFixture();
  await new Promise(setImmediate);
  fixture.fail(new Error('Artwork unavailable'));
  fixture.interval();
  await new Promise(setImmediate);
  assert.equal(fixture.requests, 2);
  assert.equal(fixture.hidden, true);
  assert.equal(fixture.disconnected, false);
  assert.ok(fixture.interval);
  assert.equal(fixture.warnings.length, 1);
});
