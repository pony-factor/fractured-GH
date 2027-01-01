const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../features/pull-requests/toggle-sidebar.js'), 'utf8',
);

function setup({ modern = false, preview = false, nested = false, initialPath = '/owner/repo/pull/68', getError, missingStorage = false } = {}) {
  const settings = { pullRequestSidebarToggleEnabled: true, pullRequestSidebarCollapsed: false };
  const location = { pathname: initialPath };
  const listeners = new Map();
  const attrs = new Map();
  const styles = new Map();
  const root = {
    setAttribute(key, value) { attrs.set(key, value); },
    removeAttribute(key) { attrs.delete(key); },
    getAttribute(key) { return attrs.get(key); },
  };
  class Element {
    constructor() {
      this.children = [];
      this.attrs = new Map();
      this.parentElement = null;
      this.isConnected = true;
    }
    append(child) {
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
    }
    prepend(child) {
      child.remove();
      child.parentElement = this;
      child.isConnected = true;
      this.children.unshift(child);
    }
    after(sibling) {
      sibling.remove();
      const parent = this.parentElement;
      sibling.parentElement = parent;
      sibling.isConnected = true;
      parent.children.splice(parent.children.indexOf(this) + 1, 0, sibling);
    }
    get firstElementChild() { return this.children[0]; }
    get previousElementSibling() {
      const siblings = this.parentElement?.children;
      return siblings?.[siblings.indexOf(this) - 1];
    }
    setAttribute(key, value) { this.attrs.set(key, value); }
    getAttribute(key) { return this.attrs.get(key); }
    removeAttribute(key) { this.attrs.delete(key); }
    addEventListener(type, cb) { this['on' + type] = cb; }
    contains(child) {
      return this.children.includes(child)
        || this.children.some(c => c.contains?.(child));
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter(c => c !== this);
      }
      this.parentElement = null;
      this.isConnected = false;
    }
  }
  Element.prototype.closest = () => null;
  Element.prototype.querySelectorAll = () => [];
  const layout = new Element();
  const main = new Element();
  const column = new Element();
  const sidebar = new Element();
  layout.append(main);
  layout.append(column);
  column.append(sidebar);
  let checksCard;
  main.querySelector = selector => selector.includes('CondensedForYouContainer__')
    ? checksCard : null;
  if (modern) {
    const pane = new Element();
    column.children = [];
    column.append(pane);
    pane.append(sidebar);
    pane.querySelector = () => null;
    column.querySelector = () => null;
  }
  sidebar.closest = selector => !modern && selector === '.Layout-sidebar' ? column : null;
  layout.querySelectorAll = selector => selector.includes(modern
    ? '[data-component="SplitPageLayout.Content"]' : '.Layout-main') ? (nested ? [column, main] : [main]) : [];
  if (nested) main.closest = () => layout;
  layout.closest = () => null;
  let onChanged;
  let mutationCallback;
  let observer;
  const document = {
    documentElement: root,
    body: {},
    head: { append(node) { styles.set(node.id, node); node.remove = () => styles.delete(node.id); } },
    createElement() { return new Element(); },
    createElementNS() { return new Element(); },
    getElementById(id) { return styles.get(id) || null; },
    querySelectorAll(selector) {
      return selector.includes(preview ? '[aria-label="Status and details"]' : modern ? '#overview-status-and-details'
        : '#partial-discussion-sidebar') ? [sidebar] : [];
    },
    addEventListener(name, cb) { listeners.set(name, cb); },
    removeEventListener(name, cb) { if (listeners.get(name) === cb) listeners.delete(name); },
  };
  let setError;
  let synchronousSetError = false;
  const errors = [];
  const chrome = {
    runtime: { id: 'test-extension' },
    storage: {
      local: {
        async get(defaults) { if (getError) throw getError; return { ...defaults, ...settings }; },
        set(changes) {
          if (setError) {
            if (synchronousSetError) throw setError;
            return Promise.reject(setError);
          }
          Object.assign(settings, changes);
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener(cb) { onChanged = cb; },
        removeListener(cb) { if (onChanged === cb) onChanged = null; },
      },
    },
  };
  if (missingStorage) delete chrome.storage;
  vm.runInNewContext(source, {
    chrome, document, location, queueMicrotask,
    console: { error(...args) { errors.push(args); } },
    window: {
      addEventListener(name, cb) { listeners.set(name, cb); },
      removeEventListener(name, cb) { if (listeners.get(name) === cb) listeners.delete(name); },
    },
    MutationObserver: class {
      constructor(cb) { mutationCallback = cb; }
      observe() { observer = this; }
      disconnect() { observer = null; }
    },
  });
  return {
    settings, location, root, main, column, styles, listeners, errors,
    invalidate() { delete chrome.runtime.id; delete chrome.storage; },
    failSet(error, synchronous = false) { setError = error; synchronousSetError = synchronous; },
    async settle() { for (let i = 0; i < 5; i++) await Promise.resolve(); },
    async click() { await main.children[0].children[0].onclick(); await Promise.resolve(); },
    button() { return main.children[0]?.children[0]; },
    async route(route) {
      location.pathname = route;
      listeners.get('popstate')();
      await Promise.resolve();
    },
    async navigateWithoutEvent(route) {
      location.pathname = route;
      if (observer) mutationCallback();
      await Promise.resolve();
      await Promise.resolve();
    },
    async storage(changes) {
      Object.assign(settings, changes);
      onChanged(Object.fromEntries(Object.entries(changes).map(([key, value]) =>
        [key, { newValue: value }])), 'local');
      await Promise.resolve();
    },
    async rerender() { mutationCallback?.(); await Promise.resolve(); },
    observing() { return Boolean(observer); },
    addChecksCard() {
      const conversation = new Element();
      checksCard = new Element();
      main.append(conversation);
      conversation.append(checksCard);
      return checksCard;
    },
    removeChecksCard() {
      checksCard.parentElement.remove();
      checksCard = null;
    },
  };
}

test('a sidebar hamburger hides the entire column and restores it', async () => {
  const app = setup();
  await app.settle();
  assert.equal(app.button().getAttribute('aria-label'), 'Hide pull request sidebar');
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
  await app.click();
  assert.equal(app.settings.pullRequestSidebarCollapsed, true);
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), 'true');
  assert.equal(app.button().getAttribute('aria-label'), 'Show pull request sidebar');
  assert.equal(app.button().getAttribute('aria-expanded'), 'false');
  assert.ok(app.column.attrs.has('data-fractured-pr-sidebar-column'));
  assert.match(app.styles.get('fractured-pr-sidebar-toggle-style').textContent,
    /display:none !important/);
  await app.click();
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
  assert.equal(app.button().getAttribute('aria-expanded'), 'true');
});

test('navigation and disabling the feature clean up the injected elements', async () => {
  const app = setup();
  await app.settle();
  await app.click();
  await app.route('/owner/repo/issues/68');
  assert.equal(app.main.children.length, 0);
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
  assert.equal(app.observing(), true, 'keep watching for client-routed PR entry');
  await app.route('/owner/repo/pull/70');
  assert.ok(app.button());
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), 'true');
  await app.storage({ pullRequestSidebarToggleEnabled: false });
  assert.equal(app.main.children.length, 0);
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
});

test('mutation redraws do not duplicate controls and stored state updates', async () => {
  const app = setup();
  await app.settle();
  await app.rerender();
  assert.equal(app.main.children.length, 1);
  await app.storage({ pullRequestSidebarCollapsed: true });
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), 'true');
  await app.storage({ pullRequestSidebarCollapsed: false });
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
});

test('the overview status heading locates the full Primer pane and its content sibling', async () => {
  const app = setup({ modern: true });
  await app.settle();
  assert.ok(app.button(), 'the overview layout gets a visible sidebar toggle');
  assert.ok(app.column.attrs.has('data-fractured-pr-sidebar-column'),
    'mark the entire pane wrapper rather than just its heading');
  assert.ok(app.main.attrs.has('data-fractured-pr-sidebar-main'));
  await app.click();
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), 'true');
  assert.equal(app.button().getAttribute('aria-label'), 'Show pull request sidebar');
  await app.rerender();
  assert.equal(app.main.children.length, 1);
  await app.click();
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
});

test('the existing toggle follows the checks card as the overview updates', async () => {
  const app = setup({ modern: true });
  await app.settle();
  const holder = app.main.firstElementChild;
  const card = app.addChecksCard();
  await app.rerender();
  assert.deepEqual(card.parentElement.children, [card, holder]);
  await app.rerender();
  assert.deepEqual(card.parentElement.children, [card, holder]);

  app.removeChecksCard();
  const replacement = app.addChecksCard();
  await app.rerender();
  assert.deepEqual(replacement.parentElement.children, [replacement, holder]);

  app.removeChecksCard();
  await app.rerender();
  assert.equal(app.main.firstElementChild, holder);
});

test('the preview sidebar can be discovered by its named region', async () => {
  const app = setup({ modern: true, preview: true });
  await app.settle();
  assert.equal(app.button().getAttribute('aria-label'), 'Hide pull request sidebar');
  assert.ok(app.column.attrs.has('data-fractured-pr-sidebar-column'));
  await app.click();
  assert.equal(app.button().getAttribute('aria-expanded'), 'false');
});

test('detects GitHub React navigation into the overview without a Turbo or popstate event', async () => {
  const app = setup({ modern: true, preview: true, initialPath: '/owner/repo/issues/68' });
  await app.settle();
  assert.equal(app.main.children.length, 0);
  assert.equal(app.observing(), true);
  await app.navigateWithoutEvent('/owner/repo/pull/68');
  assert.equal(app.button().getAttribute('aria-label'), 'Hide pull request sidebar');
  await app.click();
  await app.navigateWithoutEvent('/owner/repo/pulls');
  assert.equal(app.main.children.length, 0);
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
  await app.navigateWithoutEvent('/owner/repo/pull/69');
  assert.equal(app.button().getAttribute('aria-label'), 'Show pull request sidebar');
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), 'true');
});

test('skips outer content wrappers containing the sidebar in nested preview layouts', async () => {
  const app = setup({ modern: true, preview: true, nested: true });
  await app.settle();
  assert.equal(app.button().getAttribute('aria-label'), 'Hide pull request sidebar');
  assert.ok(app.column.attrs.has('data-fractured-pr-sidebar-column'));
  assert.ok(app.main.attrs.has('data-fractured-pr-sidebar-main'));
  await app.click();
  assert.ok(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'));
});

test('stale sidebar click cleans up when storage API disappears after reload', async () => {
  const app = setup();
  await app.settle();
  await app.click();
  const stale = app.button();
  app.invalidate();
  await assert.doesNotReject(async () => stale.onclick());
  assert.equal(app.main.children.length, 0);
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
  assert.equal(app.observing(), false);
  assert.equal(app.listeners.size, 0);
  assert.equal(app.styles.size, 0);
  assert.equal(app.settings.pullRequestSidebarCollapsed, true, 'stale click does not rewrite preferences');
  await app.rerender();
  assert.equal(app.main.children.length, 0);
});

test('synchronous invalidation during storage.set removes stale toggle', async () => {
  const app = setup();
  await app.settle();
  app.failSet(new Error('Extension context invalidated.'), true);
  await assert.doesNotReject(() => app.click());
  assert.equal(app.main.children.length, 0);
  assert.equal(app.observing(), false);
  assert.equal(app.errors.length, 0);
});

test('rejected storage.set invalidation removes stale toggle without unhandled rejection', async () => {
  const app = setup();
  await app.settle();
  app.failSet(new Error('Extension context invalidated.'));
  await assert.doesNotReject(() => app.click());
  assert.equal(app.main.children.length, 0);
  assert.equal(app.observing(), false);
  assert.equal(app.errors.length, 0);
});

test('missing storage at startup does not install listeners or controls', async () => {
  const app = setup({ missingStorage: true });
  await app.settle();
  assert.equal(app.main.children.length, 0);
  assert.equal(app.observing(), false);
  assert.equal(app.listeners.size, 0);
});

test('storage.get invalidation does not resurrect stale controls', async () => {
  const app = setup({ getError: new Error('Extension context invalidated.') });
  await app.settle();
  assert.equal(app.main.children.length, 0);
  assert.equal(app.observing(), false);
  assert.equal(app.listeners.size, 0);
  assert.equal(app.errors.length, 0);
});

test('genuine storage failures are reported without treating them as invalidation', async () => {
  const app = setup();
  await app.settle();
  const error = new Error('storage quota exceeded');
  app.failSet(error);
  await app.click();
  assert.ok(app.button());
  assert.equal(app.observing(), true);
  assert.equal(app.errors.length, 1);
  assert.equal(app.errors[0][1], error);
});

test('invalidation on a React mutation restores the sidebar without a click', async () => {
  const app = setup({ modern: true });
  await app.settle();
  await app.click();
  app.invalidate();
  await app.rerender();
  assert.equal(app.main.children.length, 0);
  assert.equal(app.root.getAttribute('data-fractured-pr-sidebar-collapsed'), undefined);
  assert.equal(app.observing(), false);
  assert.equal(app.listeners.size, 0);
});
