const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../../features/writing/spellcheck/submit-confirmation.js'),
  'utf8',
);

function setup({ imagesPending = false, ludicrousMode = false, kind = 'draft', trackCommitEdits = false, allowBlankBody = false } = {}) {
  const listeners = {};
  const state = { dialog: null, controls: [], imageBlocks: 0 };

  function event(type, target, extra = {}) {
    return {
      type, target, defaultPrevented: false, ...extra,
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
    };
  }

  class Node {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.listeners = {};
      this.isConnected = true;
      this.value = '';
      this.clicks = 0;
      this.submissions = 0;
    }
    setAttribute(name, value) { this[name] = value; }
    addEventListener(type, callback) {
      (this.listeners[type] ||= []).push(callback);
    }
    append(...nodes) { this.children.push(...nodes); }
    contains(child) { return this.children.includes(child); }
    focus() { this.focused = true; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    remove() {
      this.isConnected = false;
      if (state.dialog === this) state.dialog = null;
    }
    dispatch(evt) {
      for (const callback of this.listeners[evt.type] || []) {
        callback(evt);
        if (evt.stopped) break;
      }
      return evt;
    }
    click() {
      this.clicks += 1;
      const evt = this.dispatch(event('click', this));
      if (this.isSubmit && !evt.defaultPrevented) this.submissions += 1;
    }
  }

  const document = {
    body: { append(node) { state.dialog = node; } },
    documentElement: { append() {} },
    getElementById(id) {
      if (id === 'fractured-spellcheck-submit-warning') return state.dialog;
      if (id === 'fractured-spellcheck-submit-warning-styles') return {};
      return null;
    },
    createElement: (tag) => new Node(tag),
    addEventListener(type, callback) { listeners[type] = callback; },
    querySelectorAll(selector) {
      return selector === '[data-fractured-spellcheck-bound]' ? state.controls : [];
    },
  };
  const sandbox = {
    document,
    chrome: { storage: {
      local: { get: () => ({ then: (callback) => callback({ ludicrousMode }) }) },
      onChanged: { addListener() {} },
    } },
    queueMicrotask,
    fracturedSpellcheckImages: {
      hasUnresolved: () => imagesPending,
      preventUnresolvedSubmission(evt) {
        state.imageBlocks += 1;
        evt.preventDefault();
        evt.stopImmediatePropagation();
      },
    },
  };
  vm.runInNewContext(source, sandbox);

  const fields = { kind, trackCommitEdits, allowBlankBody, title: new Node('input'), body: new Node('textarea') };
  fields.title.value = 'Draft title';
  fields.body.value = 'Draft body';
  const submit = new Node('button');
  submit.isSubmit = true;
  const spellcheck = new Node('button');
  const form = new Node('form');
  const selections = [];
  sandbox.fracturedSpellcheckSubmitConfirmation.bind(submit, fields, spellcheck, form,
    (selection) => selections.push({ ...selection }));
  Object.assign(state, { selections, fields, submit, trustedEdit(field, value) {
    field.dispatch(event('beforeinput', field, { isTrusted: true }));
    field.value = value;
    field.dispatch(event('input', field, { isTrusted: true }));
  } });
  state.controls.push(submit);

  const actions = () => {
    assert.ok(state.dialog, 'submission warning is open');
    return state.dialog.children[2].children;
  };
  const choose = (label) => {
    const action = actions().find((button) => button.textContent === label);
    assert.ok(action, 'expected choice: ' + label);
    action.click();
  };
  const keyboard = (target, extra = {}) => {
    const evt = event('keydown', target, {
      key: 'Enter', metaKey: true, ctrlKey: false, ...extra,
    });
    listeners.keydown(evt);
    return evt;
  };
  const shortcut = (extra = {}) => keyboard(fields.body, extra);
  const documentEvent = (evt) => { listeners[evt.type](evt); return evt; };
  return { state, fields, submit, spellcheck, form, sandbox, event, choose, shortcut, keyboard, documentEvent };
}

test('Cmd+Enter shows a warning and Cancel does not submit', () => {
  const app = setup();
  const evt = app.shortcut();
  assert.equal(evt.defaultPrevented, true);
  assert.equal(app.submit.submissions, 0);
  app.choose('Cancel');
  assert.equal(app.state.dialog, null);
  assert.equal(app.submit.submissions, 0);
});

test('normal submit click warns and explicit approval resumes native submit', () => {
  const app = setup();
  app.submit.click();
  assert.equal(app.submit.submissions, 0);
  app.choose('Submit without spellcheck');
  assert.equal(app.submit.submissions, 1);
  assert.equal(app.state.dialog, null);
});

test('Run Spellcheck Only starts spellchecking without submitting', () => {
  const app = setup();
  app.shortcut();
  app.choose('Run Spellcheck Only');
  assert.equal(app.spellcheck.clicks, 1);
  assert.equal(app.submit.submissions, 0);
  assert.equal(app.state.dialog, null);
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(app.fields);
  app.submit.click();
  assert.equal(app.submit.submissions, 1);
  assert.equal(app.state.dialog, null);
});

test('spellchecked drafts do not warn again after title and body edits', () => {
  const app = setup();
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(app.fields);
  app.fields.title.value = 'Updated title';
  app.fields.body.value = 'New edits after spellchecking';
  const click = app.event('click', { closest: () => app.submit });
  assert.equal(app.documentEvent(click).defaultPrevented, false);
  assert.equal(app.shortcut().defaultPrevented, false);
  const submit = app.event('submit', app.form, { submitter: app.submit });
  assert.equal(app.documentEvent(submit).defaultPrevented, false);
  assert.equal(app.state.dialog, null);
});

test('undoing spellcheck restores the submission warning', () => {
  const app = setup();
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(app.fields);
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markUnchecked(app.fields);
  assert.equal(app.shortcut().defaultPrevented, true);
});

test('unresolved images remain blocked even when the user previously spellchecked', () => {
  const app = setup({ imagesPending: true });
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(app.fields);
  const evt = app.shortcut();
  assert.equal(evt.defaultPrevented, true);
  assert.equal(app.state.imageBlocks, 1);
  assert.equal(app.state.dialog, null);
  assert.equal(app.submit.submissions, 0);
});

test('only editor shortcuts are intercepted, and Ctrl+Enter works too', () => {
  const app = setup();
  const unrelated = app.keyboard({ tag: 'textarea' });
  app.shortcut({ metaKey: false, ctrlKey: true });
  assert.ok(app.state.dialog);
  app.choose('Cancel');
  // A keyboard event outside this composer must not be captured.
  assert.equal(unrelated.defaultPrevented, false);
  assert.equal(app.shortcut({ altKey: true }).defaultPrevented, false);
  assert.equal(app.shortcut({ shiftKey: true }).defaultPrevented, false);
  assert.equal(app.shortcut({ key: 'a' }).defaultPrevented, false);
});

test('form submit events also require review and respect the chosen action', () => {
  const app = setup();
  const evt = app.event('submit', app.form, { submitter: app.submit });
  app.form.dispatch(evt);
  assert.equal(evt.defaultPrevented, true);
  app.choose('Submit without spellcheck');
  assert.equal(app.submit.submissions, 1);
});

test('document capture blocks delegated GitHub click handlers before publishing', () => {
  const app = setup();
  const click = app.event('click', {
    closest: () => app.submit,
  });
  app.documentEvent(click);
  assert.equal(click.defaultPrevented, true);
  assert.equal(app.submit.submissions, 0);
  app.choose('Cancel');
});

test('document capture blocks form submissions without an explicit submitter', () => {
  const app = setup();
  const submit = app.event('submit', {
    contains: (control) => control === app.submit,
  });
  app.documentEvent(submit);
  assert.equal(submit.defaultPrevented, true);
  app.choose('Run Spellcheck Only');
  assert.equal(app.spellcheck.clicks, 1);
  assert.equal(app.submit.submissions, 0);
});


test('Ludicrous Mode launches spellcheck instead of warning and does not submit', () => {
  const app = setup({ ludicrousMode: true });
  app.submit.click();
  app.submit.click();
  assert.equal(app.state.dialog, null);
  assert.equal(app.spellcheck.clicks, 1);
  assert.equal(app.submit.submissions, 0);
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(app.fields);
  app.submit.click();
  assert.equal(app.submit.submissions, 1);
});

test('Ludicrous Mode respects image blocks and active checks', () => {
  const blocked = setup({ ludicrousMode: true, imagesPending: true });
  assert.equal(blocked.shortcut().defaultPrevented, true);
  assert.equal(blocked.spellcheck.clicks, 0);
  const busy = setup({ ludicrousMode: true });
  busy.spellcheck.disabled = true;
  assert.equal(busy.shortcut().defaultPrevented, true);
  assert.equal(busy.spellcheck.clicks, 0);
});

test('commit dialogs only intercept unchecked messages in Ludicrous Mode', () => {
  const normal = setup({ kind: 'commit' });
  normal.submit.click();
  assert.equal(normal.submit.submissions, 1);
  const automatic = setup({ kind: 'commit', ludicrousMode: true });
  assert.equal(automatic.shortcut().defaultPrevented, true);
  assert.equal(automatic.spellcheck.clicks, 1);
  assert.equal(automatic.submit.submissions, 0);
});

test('Ludicrous Mode checks a fresh comment once and allows later edits', () => {
  const app = setup({ ludicrousMode: true, kind: 'comment' });
  const click = () => app.documentEvent(app.event('click', { closest: () => app.submit }));
  assert.equal(click().defaultPrevented, true);
  assert.equal(app.spellcheck.clicks, 1);
  assert.equal(app.submit.submissions, 0);
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(app.fields);
  app.fields.body.value = 'Reviewed and edited comment';
  assert.equal(click().defaultPrevented, false);
  assert.equal(app.shortcut().defaultPrevented, false);
  assert.equal(app.spellcheck.clicks, 1);
});

test('untouched file commit defaults pass click and keyboard without launching spellcheck', () => {
  const app = setup({ kind: 'commit', ludicrousMode: true, trackCommitEdits: true });
  const { fields, submit, selections } = app.state;
  fields.title.value = '';
  fields.title.setAttribute('placeholder', 'Update README.md');
  fields.body.value = '';
  submit.click();
  fields.title.value = 'Update README.md'; // React hydration does not send a trusted edit.
  fields.body.value = 'Native description';
  submit.click();
  assert.equal(submit.submissions, 2);
  assert.equal(app.keyboard(fields.title).defaultPrevented, false);
  assert.deepEqual(selections, []);
});

test('only genuine edits from hydrated defaults are selected until they are reverted', async () => {
  const app = setup({ kind: 'commit', ludicrousMode: true, trackCommitEdits: true });
  const { fields, submit, selections, trustedEdit } = app.state;
  fields.title.value = 'Update README.md';
  fields.body.value = '';
  trustedEdit(fields.title, 'Update teh guide');
  submit.click();
  assert.deepEqual(selections, [{ title: true, body: false }]);
  await Promise.resolve();
  trustedEdit(fields.title, 'Update README.md');
  trustedEdit(fields.body, 'Clarifiy the guide');
  submit.click();
  assert.deepEqual(selections, [{ title: true, body: false }, { title: false, body: true }]);
  trustedEdit(fields.body, '');
  submit.click();
  assert.equal(submit.submissions, 1);
});

test('authored file commit title and description are checked together only once', async () => {
  const app = setup({ kind: 'commit', ludicrousMode: true, trackCommitEdits: true });
  const { fields, submit, selections, trustedEdit } = app.state;
  trustedEdit(fields.title, 'Update teh guide');
  trustedEdit(fields.body, 'Clarifiy the setup');
  assert.equal(app.keyboard(fields.body).defaultPrevented, true);
  assert.deepEqual(selections, [{ title: true, body: true }]);
  app.sandbox.fracturedSpellcheckSubmitConfirmation.markChecked(fields);
  await Promise.resolve();
  trustedEdit(fields.body, 'A follow-up edit');
  submit.click();
  assert.equal(submit.submissions, 1);
  assert.equal(selections.length, 1);
});

test('blank PR reviews reach GitHub in both spellcheck modes', () => {
  for (const ludicrousMode of [false, true]) {
    const { fields, submit, spellcheck, state } = setup({ kind: 'comment', allowBlankBody: true, ludicrousMode });
    fields.body.value = ' \n ';
    submit.click();
    assert.equal(submit.submissions, 1);
    assert.equal(spellcheck.clicks, 0);
    assert.equal(state.dialog, null);
  }
});

test('written PR reviews still spellcheck, and pending images still block blank reviews', () => {
  const written = setup({ kind: 'comment', allowBlankBody: true, ludicrousMode: true });
  written.submit.click();
  assert.equal(written.submit.submissions, 0);
  assert.equal(written.spellcheck.clicks, 1);
  const pending = setup({ kind: 'comment', allowBlankBody: true, imagesPending: true, ludicrousMode: true });
  pending.fields.body.value = '';
  pending.submit.click();
  assert.equal(pending.submit.submissions, 0);
  assert.equal(pending.state.imageBlocks, 1);
});
