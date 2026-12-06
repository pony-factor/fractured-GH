const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../features/people/bot-hovercards.js'), 'utf8');

function anchor(href, attributes = {}) {
  const attrs = new Map(Object.entries({ href, ...attributes }));
  return {
    attrs, isConnected: true,
    getAttribute: (key) => attrs.get(key) ?? null,
    hasAttribute: (key) => attrs.has(key),
    setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: (key) => attrs.delete(key),
  };
}

function start(links, pathname = '/') {
  let mutation;
  let observation;
  let popover;
  const listeners = new Map();
  vm.runInNewContext(source, {
    URL, location: { origin: 'https://github.com', pathname },
    innerWidth: 800, innerHeight: 600,
    document: {
      querySelectorAll: () => links,
      querySelector: () => null,
      addEventListener: (type, listener) => listeners.set(type, listener),
      documentElement: { append: (style, card) => { popover = card; } },
      createElement: () => ({
        style: {}, children: [], offsetWidth: 300, offsetHeight: 100,
        setAttribute() {}, addEventListener() {},
        append(...children) { this.children.push(...children); },
        replaceChildren(...children) { this.children = children; },
        showPopover() { this.open = true; },
        matches() { return this.open; },
      }),
    },
    addEventListener() {}, clearTimeout,
    requestAnimationFrame: (callback) => callback(),
    MutationObserver: class {
      constructor(callback) { mutation = callback; }
      observe(target, options) { observation = options; }
    },
  });
  return {
    rescan: () => mutation(),
    observation,
    enter: (type, target) => listeners.get(type)({ target }),
    get popover() { return popover; },
  };
}

test('bot contributors use app links and no longer request user hovercards', () => {
  const links = ['codex-pony[bot]', 'lindsey-pony%5Bbot%5D'].map((name) => anchor('/' + name, {
    'data-hovercard-url': '/users/' + name + '/hovercard',
    'data-hovercard-type': 'user',
    'aria-label': name,
  }));
  const feature = start(links);
  for (const [index, slug] of ['codex-pony', 'lindsey-pony'].entries()) {
    assert.equal(links[index].getAttribute('href'), '/apps/' + slug);
    assert.equal(links[index].getAttribute('data-fractured-bot-profile'), slug);
    assert.equal(links[index].hasAttribute('data-hovercard-url'), false);
    assert.equal(links[index].hasAttribute('data-hovercard-type'), false);
    assert.ok(links[index].getAttribute('aria-label'));
  }
  feature.rescan();
  assert.equal(links[0].getAttribute('data-fractured-bot-profile'), 'codex-pony');
});

test('normal profiles, app links, external links and malformed routes retain their hovercards', () => {
  const hrefs = ['/codex', '/apps/codex-pony', 'https://example.com/codex-pony[bot]',
    '/owner/repo[bot]', '/bad%ZZ[bot]', '/%3Cimg%3E[bot]'];
  const links = hrefs.map((href) => anchor(href, { 'data-hovercard-url': '/original/hovercard' }));
  start(links);
  links.forEach((link, index) => {
    assert.equal(link.getAttribute('href'), hrefs[index]);
    assert.equal(link.getAttribute('data-hovercard-url'), '/original/hovercard');
    assert.equal(link.hasAttribute('data-fractured-bot-profile'), false);
  });
});

test('dynamic bot links and restored native attributes are repaired after navigation', () => {
  const links = [];
  const feature = start(links);
  const link = anchor('https://github.com/codex-pony[bot]');
  links.push(link);
  feature.rescan();
  assert.equal(link.getAttribute('href'), '/apps/codex-pony');
  link.setAttribute('data-hovercard-url', '/users/codex-pony%5Bbot%5D/hovercard');
  feature.rescan();
  assert.equal(link.hasAttribute('data-hovercard-url'), false);
  link.setAttribute('href', '/human');
  feature.rescan();
  assert.equal(link.hasAttribute('data-fractured-bot-profile'), false);
  assert.equal(feature.observation.childList, true);
  assert.equal(feature.observation.subtree, true);
});

test('commit authors open the app card and preserve their commit history links', () => {
  const href = '/owner/repo/commits?author=flawless-pony%5Bbot%5D';
  const author = anchor(href);
  author.closest = (selector) => selector === 'a[href]' ? author : null;
  author.matches = () => false;
  author.getBoundingClientRect = () => ({ left: 12, bottom: 34 });
  const avatar = {
    closest: (selector) => selector.startsWith('img') ? avatar : null,
    matches: (selector) => selector.startsWith('img'),
    getAttribute: (name) => name === 'alt' ? 'flawless-pony[bot]' : null,
    getBoundingClientRect: () => ({ left: 40, bottom: 34 }),
  };
  for (const pathname of [
    '/owner/repo',
    '/owner/repo/pull/110/changes/11993f1',
    '/owner/repo/commits/main/',
    '/owner/repo/commits',
  ]) {
    const feature = start([author], pathname);
    feature.enter('focusin', author);
    assert.equal(feature.popover.open, true, pathname);
    assert.equal(feature.popover.children[0].href, '/apps/flawless-pony');
    assert.equal(author.getAttribute('href'), href);
    feature.enter('pointerover', avatar);
    assert.equal(feature.popover.style.left, '40px');
  }

  const otherPage = start([author], '/owner/repo/pull/110/changes');
  otherPage.enter('pointerover', author);
  otherPage.enter('pointerover', avatar);
  assert.equal(otherPage.popover, undefined);

  author.setAttribute('href', '/owner/repo/commits?author=human');
  const human = start([author], '/owner/repo/pull/110/changes/11993f1');
  human.enter('focusin', author);
  assert.equal(human.popover, undefined);
});
