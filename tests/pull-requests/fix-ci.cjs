const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname,
  '../../features/pull-requests/fix-ci.js'), 'utf8');

function setup(pathname) {
  const location = { pathname };
  const callbacks = {};
  const tasks = [];
  let link = null;
  let linkParent = null;
  let observer, onStorage;
  const cluster = {};
  let withCode = true;
  const bell = { matches: () => true, querySelector: () => ({}), querySelectorAll: () => [] };
  const code = {
    parentElement: cluster,
    matches: () => true,
    closest: () => null,
    querySelector: () => ({}),
    nextElementSibling: bell,
    get previousElementSibling() { return linkParent === cluster ? link : null; },
    before(node) { link = node; linkParent = cluster; },
  };
  const header = {
    matches: () => false,
    querySelectorAll: () => withCode ? [code] : [],
  };
  cluster.parentElement = header;
  const heading = { parentElement: header, closest: () => header };
  let title = heading;
  const document = {
    querySelector() { return title; },
    querySelectorAll(selector) {
      assert.equal(selector, 'a#fractured-fix-ci');
      return link ? [link] : [];
    },
    createElement(tag) {
      assert.equal(tag, 'a');
      return {
        style: {},
        setAttribute(name, value) { this[name] = value; },
        remove() { link = null; linkParent = null; },
      };
    },
    addEventListener(name, callback) { callbacks[name] = callback; },
  };
  vm.runInNewContext(source, {
    document, location, URL, URLSearchParams,
    chrome: { storage: {
      onChanged: { addListener(listener) { onStorage = listener; } },
      local: { get(defaults) { return { then(callback) {
        callback(defaults);
        return { catch() {} };
      } }; } },
    } },
    window: { addEventListener(name, callback) { callbacks[name] = callback; } },
    queueMicrotask(callback) { tasks.push(callback); },
    MutationObserver: class {
      constructor(callback) { observer = callback; }
      observe() {}
    },
  });
  function flush() {
    while (tasks.length) tasks.shift()();
  }
  flush();
  return {
    get link() { return link; },
    get beforeCode() { return code.previousElementSibling; },
    navigate(pathname, event = 'turbo:load') {
      location.pathname = pathname;
      callbacks[event]();
      flush();
    },
    mutate() { observer(); flush(); },
    setEnabled(enabled) { onStorage({ fixCiEnabled: { newValue: enabled } }, 'local'); flush(); },
    setTitle(present) { title = present ? heading : null; observer(); flush(); },
    setCode(present) { withCode = present; observer(); flush(); },
  };
}

test('opens ChatGPT in a separate tab with the canonical PR URL', () => {
  for (const suffix of ['', '/files', '/checks', '/commits']) {
    const app = setup('/pony-factor/fractured-GH/pull/42' + suffix);
    const url = new URL(app.link.href);
    assert.equal(url.origin, 'https://chatgpt.com');
    assert.equal(new URLSearchParams(url.hash.slice(1)).get('fractured-fix-ci'),
      '/pony-factor/fractured-GH/pull/42');
    assert.equal(app.link.target, '_blank');
    assert.equal(app.link.rel, 'noopener noreferrer');
    assert.equal(app.link.textContent, '🔮');
    assert.equal(app.link['aria-label'], 'Fix CI in ChatGPT');
  }
});

test('updates the existing link during navigation and removes it outside PRs', () => {
  const app = setup('/owner/repo/pull/1');
  const original = app.link;
  app.mutate();
  assert.equal(app.link, original);
  app.navigate('/other/project/pull/2/files');
  assert.equal(app.link, original);
  assert.equal(new URLSearchParams(new URL(app.link.href).hash.slice(1)).get('fractured-fix-ci'),
    '/other/project/pull/2');
  app.navigate('/other/project/issues/2', 'popstate');
  assert.equal(app.link, null);
  app.navigate('/other/project/pulls', 'pjax:end');
  assert.equal(app.link, null);
});

test('handles a PR heading that is temporarily absent', () => {
  const app = setup('/owner/repo/pull/1');
  app.setTitle(false);
  assert.equal(app.link, null);
  app.setTitle(true);
  assert.ok(app.link);
});

test('places the shortcut immediately before Code and hides it while the toolbar is absent', () => {
  const app = setup('/PDF-magic/opener/pull/819');
  assert.equal(app.beforeCode, app.link);
  app.setCode(false);
  assert.equal(app.link, null);
  app.setCode(true);
  assert.equal(app.beforeCode, app.link);
});

test('disable removes the shortcut and enabling restores it', () => {
  const app = setup('/owner/repo/pull/7');
  assert.equal(app.beforeCode, app.link);
  app.setEnabled(false);
  assert.equal(app.link, null);
  app.mutate();
  assert.equal(app.link, null);
  app.setEnabled(true);
  assert.equal(app.beforeCode, app.link);
});

function setupChat() {
  const location = new URL('https://chatgpt.com/#fractured-fix-ci=%2FPDF-magic%2Fopener%2Fpull%2F819');
  const tasks = [];
  const historyState = {};
  let composer;
  let sends = 0;
  let sendEnabled = false;
  vm.runInNewContext(source, {
    location, URL, URLSearchParams,
    window: { setTimeout(callback) { tasks.push(callback); } },
    history: {
      state: historyState,
      replaceState(state, _unused, url) {
        assert.equal(state, historyState);
        location.href = url.href;
      },
    },
    document: {
      querySelector() { return composer; },
      querySelectorAll() {
        return [{
          disabled: !sendEnabled,
          getClientRects() { return [{}]; },
          getAttribute() { return null; },
          click() { sends++; },
        }];
      },
      execCommand(command, _unused, text) {
        assert.equal(command, 'insertText');
        composer.value = text + composer.value;
      },
    },
  });
  return {
    location, tasks,
    get sends() { return sends; },
    mount(value) {
      composer = {
        value,
        getClientRects() { return [{}]; },
        focus() {},
        setSelectionRange(start, end) { assert.deepEqual([start, end], [0, 0]); },
      };
      return composer;
    },
    enableSend() { sendEnabled = true; },
  };
}

test('submits the PR prompt once the ChatGPT composer can send', () => {
  const app = setupChat();
  const composer = app.mount('');
  app.tasks.shift()();
  assert.equal(composer.value, 'fix ci https://github.com/PDF-magic/opener/pull/819');
  assert.equal(app.sends, 0);
  app.enableSend();
  app.tasks.shift()();
  assert.equal(app.sends, 1);
  assert.equal(app.location.hash, '');
  assert.equal(app.tasks.length, 0);
});

test('preserves and does not submit a pre-existing draft', () => {
  const app = setupChat();
  const composer = app.mount('Existing draft');
  app.enableSend();
  app.tasks.shift()();
  assert.equal(composer.value, 'Existing draft');
  assert.equal(app.sends, 0);
  assert.equal(app.tasks.length, 0);
});
