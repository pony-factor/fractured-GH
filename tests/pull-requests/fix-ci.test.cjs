const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname,
  '../../features/pull-requests/fix-ci.js'), 'utf8');

function setup(pathname, withSidebar = false) {
  const location = { pathname };
  const callbacks = {};
  const tasks = [];
  let link = null;
  let linkParent = null;
  let observer;
  const heading = {
    get nextElementSibling() { return linkParent === this ? link : null; },
    after(node) { link = node; linkParent = this; },
  };
  let title = heading;
  const hamburger = {};
  const sidebar = {
    get firstElementChild() { return linkParent === this ? link : hamburger; },
    prepend(node) { link = node; linkParent = this; },
  };
  const document = {
    getElementById(id) {
      if (id === 'fractured-pr-sidebar-toggle-holder' && withSidebar) return sidebar;
      return link?.id === id ? link : null;
    },
    querySelector() { return title; },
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
    get sidebarFirst() { return sidebar.firstElementChild; },
    navigate(pathname, event = 'turbo:load') {
      location.pathname = pathname;
      callbacks[event]();
      flush();
    },
    mutate() { observer(); flush(); },
    setTitle(present) { title = present ? heading : null; observer(); flush(); },
    setSidebar(present) { withSidebar = present; observer(); flush(); },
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
    assert.equal(app.link.textContent, '🔧');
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

test('moves above the hamburger when the sidebar control arrives', () => {
  const app = setup('/PDF-magic/opener/pull/819');
  const original = app.link;
  assert.notEqual(app.sidebarFirst, original);
  app.setSidebar(true);
  assert.equal(app.sidebarFirst, original);
  app.setSidebar(false);
  assert.equal(app.link, original);
  assert.notEqual(app.sidebarFirst, original);
});

test('fills the ChatGPT composer after it mounts and clears the handoff', () => {
  const location = new URL('https://chatgpt.com/#fractured-fix-ci=%2FPDF-magic%2Fopener%2Fpull%2F819');
  const tasks = [];
  const historyState = {};
  let composer;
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
      execCommand(command, _unused, text) {
        assert.equal(command, 'insertText');
        composer.value = text + composer.value;
      },
    },
  });
  composer = {
    value: 'Existing draft',
    getClientRects() { return [{}]; },
    focus() {},
    setSelectionRange(start, end) { assert.deepEqual([start, end], [0, 0]); },
  };
  tasks.shift()();
  assert.equal(composer.value, 'fix ci https://github.com/PDF-magic/opener/pull/819\n\nExisting draft');
  assert.equal(location.hash, '');
  assert.equal(tasks.length, 0);
});
