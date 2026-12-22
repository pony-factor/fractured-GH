const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../features/pull-requests/hide-protip.js'), 'utf8',
);

class TextNode {
  constructor(value) { this.textContent = value; }
}

class ElementMock {
  constructor(tagName, children = [], attrs = {}) {
    this.tagName = tagName.toLowerCase();
    this.attrs = attrs;
    this.hidden = false;
    this.children = [];
    this.append(...children);
  }
  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new TextNode(node) : node;
      child.parentElement = this;
      this.children.push(child);
    }
  }
  matches(selector) {
    return selector.split(',').map(x => x.trim()).some((part) => {
      if (part.startsWith('[')) return Object.hasOwn(this.attrs, part.slice(1, -1));
      return part === this.tagName;
    });
  }
  closest(selector) {
    if (this.matches(selector)) return this;
    return this.parentElement?.closest(selector);
  }
  get textContent() { return this.children.map(child => child.textContent).join(''); }
  getAttribute(name) { return this.attrs[name] || null; }
  setAttribute(name, value) { this.attrs[name] = value; }
  removeAttribute(name) { delete this.attrs[name]; }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  querySelectorAll(selector) {
    const found = [];
    function walk(root) {
      for (const child of root.children) {
        if (!(child instanceof ElementMock)) continue;
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    }
    walk(this);
    return found;
  }
}

function el(tag, ...children) { return new ElementMock(tag, children); }
function anchor(text) { return new ElementMock('a', [text], { href: '#tip' }); }
function lineTip() {
  return el('div', el('span', 'ProTip! Add comments to specific lines under ',
    anchor('Files changed'), '.'));
}
function patchTip() {
  return el('div', el('svg'), el('p', 'ProTip! Add ',
    anchor('.patch'), ' or ', anchor('.diff'),
    ' to the end of URLs for Git’s plaintext views.'));
}

async function setup(enabled = true, pathname = '/owner/repo/pull/42') {
  const container = el('main');
  const listeners = {};
  const styles = new Map();
  let onMutation;
  let onStorageChange;
  const document = {
    documentElement: container,
    head: { append(style) { styles.set(style.id, style); } },
    getElementById: id => styles.get(id),
    createElement: () => ({ remove() { styles.delete(this.id); } }),
    querySelectorAll: selector => container.querySelectorAll(selector),
    addEventListener(name, callback) { listeners[name] = callback; },
  };
  vm.runInNewContext(source, {
    chrome: { storage: {
      local: { get: async () => ({ hidePullRequestProtip: enabled }) },
      onChanged: { addListener(callback) { onStorageChange = callback; } },
    } },
    document, location: { pathname },
    Element: ElementMock,
    queueMicrotask,
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() {}
    },
  });
  async function flush() { for (let i = 0; i < 4; i++) await Promise.resolve(); }
  await flush();
  return {
    container, styles,
    async emit(node) { onMutation?.([{ addedNodes: [node] }]); await flush(); },
    async navigate(name) { listeners[name]?.(); await flush(); },
    async toggle(value, area = 'local') {
      onStorageChange?.({ hidePullRequestProtip: { newValue: value } }, area);
      await flush();
    },
  };
}

test('hides both line-comment and patch/diff tips while leaving unrelated text visible', async () => {
  const page = await setup();
  const line = lineTip();
  const patch = patchTip();
  const unrelated = el('p', 'ProTip! Keep a copy of your notes.');
  page.container.append(line, patch, unrelated);
  await page.navigate('turbo:load');
  assert.equal(line.hidden, true);
  assert.equal(patch.hidden, true);
  assert.equal(unrelated.hidden, false);
});

test('hides tips inserted after initial load and restores them when disabled', async () => {
  const page = await setup(true);
  const patch = patchTip();
  const form = el('div', el('textarea'), patch, el('button', 'Comment'));
  page.container.append(form);
  await page.emit(patch);
  assert.equal(patch.hidden, true);
  assert.equal(form.hidden, false);
  await page.toggle(false);
  assert.equal(patch.hidden, false);
  await page.toggle(true);
  assert.equal(patch.hidden, true);
});

test('respects a disabled preference and ignores unrelated storage changes', async () => {
  const page = await setup(false);
  const patch = patchTip();
  page.container.append(patch);
  await page.navigate('turbo:load');
  assert.equal(patch.hidden, false);
  await page.toggle(true, 'sync');
  assert.equal(patch.hidden, false);
  await page.toggle(true);
  assert.equal(patch.hidden, true);
});

test('hides both native and newly inserted standalone inbox ProTips with the existing preference', async () => {
  const page = await setup(false, '/notifications');
  const styleId = 'fractured-github-hide-inbox-protip';
  const attribute = 'data-fractured-github-inbox-protip';
  assert.equal(page.styles.has(styleId), false);
  await page.toggle(true);
  assert.match(page.styles.get(styleId).textContent, /\.js-notifications-list-protip/);
  assert.ok(page.styles.get(styleId).textContent.includes(`[${attribute}]`));

  const tip = el('div', el('svg'), el('div', el('strong', 'ProTip!'),
    ' Triage notifications on the go with GitHub Mobile for ', anchor('iOS'), ' or ', anchor('Android'), '.'));
  const pagination = el('div', el('button', 'Next'));
  const footer = el('div', tip, pagination);
  page.container.append(footer);
  await page.emit(footer);
  assert.ok(Object.hasOwn(tip.attrs, attribute));
  assert.ok(!Object.hasOwn(footer.attrs, attribute));
  assert.ok(!Object.hasOwn(pagination.attrs, attribute));

  await page.toggle(false);
  assert.equal(page.styles.has(styleId), false);
  assert.ok(!Object.hasOwn(tip.attrs, attribute));
});

test('both notice switches appear only under Pull requests > Hints and reminders', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../options.html'), 'utf8');
  const general = html.split('id="settings-panel-general"')[1].split('</section>')[0];
  const pullRequests = html.split('id="settings-panel-pull-requests"')[1].split('</section>')[0];
  const hints = pullRequests.split('<span>Hints and reminders</span>')[1].split('</details>')[0];
  for (const setting of ['hide-contributing-guidelines-notice', 'hide-pull-request-protip']) {
    assert.equal((html.match(new RegExp('id="' + setting + '"', 'g')) || []).length, 1);
    assert.ok(hints.includes('id="' + setting + '"'));
    assert.ok(!general.includes('id="' + setting + '"'));
  }
});
