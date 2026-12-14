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
  let observer;
  let title = {
    get nextElementSibling() { return link; },
    after(node) { link = node; },
  };
  const document = {
    getElementById(id) { return link?.id === id ? link : null; },
    querySelector() { return title; },
    createElement(tag) {
      assert.equal(tag, 'a');
      return { style: {}, remove() { link = null; } };
    },
    addEventListener(name, callback) { callbacks[name] = callback; },
  };
  vm.runInNewContext(source, {
    document, location, URL,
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
    navigate(pathname, event = 'turbo:load') {
      location.pathname = pathname;
      callbacks[event]();
      flush();
    },
    mutate() { observer(); flush(); },
    setTitle(value) { title = value; observer(); flush(); },
  };
}

test('opens ChatGPT in a separate tab with the canonical PR URL', () => {
  for (const suffix of ['', '/files', '/checks', '/commits']) {
    const app = setup('/pony-factor/fractured-GH/pull/42' + suffix);
    const url = new URL(app.link.href);
    assert.equal(url.origin, 'https://chatgpt.com');
    assert.equal(url.searchParams.get('q'), 'fix ci https://github.com/pony-factor/fractured-GH/pull/42');
    assert.equal(app.link.target, '_blank');
    assert.equal(app.link.rel, 'noopener noreferrer');
    assert.equal(app.link.textContent, 'Fix CI');
  }
});

test('updates the existing link during navigation and removes it outside PRs', () => {
  const app = setup('/owner/repo/pull/1');
  const original = app.link;
  app.mutate();
  assert.equal(app.link, original);
  app.navigate('/other/project/pull/2/files');
  assert.equal(app.link, original);
  assert.equal(new URL(app.link.href).searchParams.get('q'),
    'fix ci https://github.com/other/project/pull/2');
  app.navigate('/other/project/issues/2', 'popstate');
  assert.equal(app.link, null);
  app.navigate('/other/project/pulls', 'pjax:end');
  assert.equal(app.link, null);
});

test('handles a PR heading that is temporarily absent', () => {
  const app = setup('/owner/repo/pull/1');
  app.setTitle(null);
  assert.equal(app.link, null);
  app.setTitle({ nextElementSibling: null, after(node) { this.nextElementSibling = node; } });
});
