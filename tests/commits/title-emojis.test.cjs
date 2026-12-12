const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../features/commits/title-emojis.js'), 'utf8',
);

async function setup(pathname, action, attrs = { name: 'message', 'aria-label': 'Message' }, dialog = true) {
  class Element {}
  class HTMLInputElement extends Element {
    constructor() {
      super();
      this.type = 'text';
      this.value = 'Delete obsolete.md';
      this.id = attrs.id || '';
      this.attributes = { ...attrs };
      this.isConnected = true;
      this.events = [];
    }
    getAttribute(name) { return this.attributes[name] || null; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    setAttribute(name, value) { this.attributes[name] = value; }
    closest(selector) {
      if (selector === 'dialog, [role="dialog"]') return dialog ? owner : null;
      if (selector === 'form') return dialog ? null : owner;
      return panel;
    }
    addEventListener() {}
    dispatchEvent(event) { this.events.push(event.type); }
  }
  class HTMLTextAreaElement extends Element {}
  class Document {
    querySelectorAll(selector) {
      return selector === 'input:not([type]), input[type="text"], textarea' ? [field] : [];
    }
    querySelector() { return null; }
    addEventListener() {}
    removeEventListener() {}
  }
  const field = new HTMLInputElement();
  const panel = { querySelectorAll: () => [], textContent: '' };
  const owner = {
    querySelectorAll: () => [{ textContent: action, getAttribute: () => null }],
  };
  const document = new Document();
  vm.runInNewContext(source, {
    document, Document, Element, HTMLInputElement, HTMLTextAreaElement,
    DocumentFragment: class {},
    Event: class { constructor(type) { this.type = type; } },
    MutationObserver: class { observe() {} disconnect() {} },
    queueMicrotask,
    requestAnimationFrame: callback => callback(),
    window: { location: { pathname }, addEventListener() {}, removeEventListener() {} },
    chrome: { storage: {
      onChanged: { addListener() {} },
      local: { get: async () => ({ commitTitleEmojis: true }) },
    } },
  });
  await Promise.resolve();
  return field;
}

test('prefixes a deletion title in a nested commit panel or standalone form', async () => {
  for (const dialog of [true, false]) {
    for (const action of ['Commit changes', 'Propose changes', 'Delete file']) {
      const field = await setup('/example/repo/delete/main/docs/obsolete.md', action, undefined, dialog);
      assert.equal(field.value, '🗑️ Delete obsolete.md');
      assert.deepEqual(field.events, ['input', 'change']);
    }
  }
});

test('does not treat a description or unrelated delete button as a commit title', async () => {
  for (const [pathname, action, attrs] of [
    ['/example/repo/delete/main/docs/obsolete.md', 'Delete file', { name: 'description' }],
    ['/example/repo/delete/main/docs/obsolete.md', 'Cancel', { name: 'message' }],
    ['/example/repo/pull/42', 'Delete file', { name: 'message' }],
  ]) {
    const field = await setup(pathname, action, attrs);
    assert.equal(field.value, 'Delete obsolete.md');
    assert.deepEqual(field.events, []);
  }
});
