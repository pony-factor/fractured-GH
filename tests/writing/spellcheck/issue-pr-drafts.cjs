const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../../features/writing/spellcheck/issue-pr-drafts.js'), 'utf8',
);

function setup({
  pathname, search = '', submit = 'Comment', bodySelector = 'textarea[name="comment[body]"]',
  draft = false, secondSubmit = null, publishedControls = false, toolbarLayout = 'block',
  otherFooterContent = false, hostname = 'github.com', commit = false, suggestion = false,
  issueForm = false, multipleTextareas = false, deletionForm = false,
}) {
  const events = {};
  const enhancers = [];
  const confirmationBindings = [];

  class Element {
    constructor(text = '') {
      this.textContent = text;
      this.value = text;
      this.isConnected = true;
      this.parentElement = null;
      this.attributes = {};
      this.children = [];
      this.style = {};
      this.className = '';
      this.classList = { add: (name) => { this.className = `${this.className} ${name}`.trim(); } };
    }
    matches(selector) {
      return Boolean(this.publishedCard)
        || (selector === 'button, input[type="submit"], input[type="hidden"]'
          && this.tagName === 'BUTTON');
    }
    getClientRects() { return [1]; }
    getAttribute(name) { return this.attributes[name] || null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    addEventListener() {}
    closest(selector) {
      if (selector === 'form, dialog, [role="dialog"]') return this.form;
      if (commit && !deletionForm && selector === 'dialog, [role="dialog"]') return this.form || form;
      if (deletionForm && selector === 'form') return this.form || null;
      return null;
    }
    before(actions) {
      if (actions.className !== 'fractured-spellcheck-actions') return;
      assert.ok(this.form, 'published comment controls must never be enhanced');
      this.form.actions = actions;
      this.form.children.splice(this.form.children.indexOf(this), 0, actions);
      this.form.enhancer = actions.children.find(node => node.className === 'fractured-spellcheck-enhancer');
      enhancers.push(this.form.enhancer);
    }
    querySelector(selector) {
      return selector === '.fractured-spellcheck-enhancer' ? this.enhancer || null : null;
    }
    querySelectorAll(selector) {
      // Only the composer form contains the draft fields. Published comment
      // cards and unrelated ancestors must not pretend to own that textarea.
      if (this !== form) return [];
      if (commit && selector === 'input[name="message"]' && deletionForm) return [title];
      if (commit && selector === 'input[type="text"], input:not([type])') return [title];
      if (commit && !deletionForm && selector === 'textarea[placeholder*="extended description" i]') return [body];
      if (deletionForm && selector === 'textarea[name="description"]') return [body];
      if (draft && selector === 'input[name="issue[title]"]') return [title];
      if (draft && selector === 'textarea[name="issue[body]"]') return [body];
      if (issueForm && selector === 'input#issue-form-title') return [title];
      if (issueForm && selector === 'textarea') return multipleTextareas ? [body, new Element()] : [body];
      if (!draft && selector === bodySelector) return [body];
      if (!draft && selector === 'textarea') return [body];
      return [];
    }
    append(...nodes) { this.children.push(...nodes); }
  }

  const form = new Element(suggestion ? 'Apply suggestion' : '');
  const body = new Element('Original text');
  const title = new Element('Issue title');
  const controls = [new Element(submit)];
  if (secondSubmit) controls.push(new Element(secondSubmit));
  for (const control of controls) {
    control.form = form;
    control.parentElement = form;
    control.tagName = 'BUTTON';
  }
  form.children.push(...controls);
  if (otherFooterContent) {
    const note = new Element('Other GitHub footer content');
    note.tagName = 'DIV';
    form.children.unshift(note);
  }

  if (publishedControls) {
    // Both buttons belong to a *published* comment above the composer.
    // Its parent eventually includes the draft textarea, but the enhancer
    // must not escape the comment card to find it.
    const publishedCard = new Element();
    publishedCard.publishedCard = true;
    publishedCard.parentElement = form;
    for (const label of ['Reply', 'Comment actions']) {
      const postedButton = new Element(label);
      postedButton.parentElement = publishedCard;
      controls.push(postedButton);
    }

    // Even without a recognized comment class, do not climb through an
    // arbitrary number of ancestors to an unrelated editor.
    let ancestor = form;
    for (let i = 0; i < 7; i += 1) {
      const wrapper = new Element();
      wrapper.parentElement = ancestor;
      ancestor = wrapper;
    }
    const unrelatedButton = new Element('Reply');
    unrelatedButton.parentElement = ancestor;
    controls.push(unrelatedButton);
  }

  const document = {
    body: {},
    documentElement: { append() {} },
    getElementById: () => null,
    createElement: () => new Element(),
    querySelectorAll(selector) {
      return selector === 'button, input[type="submit"]' ? controls : [];
    },
    addEventListener(name, callback) { events[name] = callback; },
  };
  const window = { addEventListener(name, callback) { events[name] = callback; } };
  const chrome = { storage: { onChanged: { addListener() {} } } };

  vm.runInNewContext(source, {
    document, window, chrome,
    fracturedSpellcheckImageDialog: hostname === 'github.com' ? {} : undefined,
    fracturedSpellcheckSubmitConfirmation: { bind: (_control, fields) => confirmationBindings.push(fields) },
    Element, Document: class {},
    MutationObserver: class { observe() {} },
    URLSearchParams,
    location: { hostname, pathname, search, href: `https://${hostname}${pathname}${search}` },
    queueMicrotask: callback => callback(),
    getComputedStyle: () => ({ display: toolbarLayout, columnGap: '12px' }),
  });

  function replaceCommentButton() {
    const previous = controls[0];
    const next = new Element('Comment');
    next.form = form;
    next.parentElement = form;
    next.tagName = 'BUTTON';
    previous.isConnected = false;
    form.children[form.children.indexOf(previous)] = next;
    controls[0] = next;
    events.input();
    return next;
  }

  return { enhancers, events, actions: form.actions, form, confirmationBindings, replaceCommentButton };
}

test('adds spellcheck to a newly composed PR conversation comment', () => {
  const app = setup({ pathname: '/pony-factor/fractured-GH/pull/51' });
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.enhancers[0].title, 'Spellcheck this comment');
  app.events['turbo:load']();
  assert.equal(app.enhancers.length, 1, 'navigation does not create duplicate buttons');
});

test('rebinds a replacement native Comment button without duplicating controls', () => {
  const app = setup({ pathname: '/pony-factor/fractured-GH/pull/51' });
  const button = app.replaceCommentButton();
  assert.equal(button.getAttribute('data-fractured-spellcheck-bound'), 'true');
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.confirmationBindings.length, 2);
  assert.equal(app.confirmationBindings[0].body, app.confirmationBindings[1].body);
});

test('adds only Spellcheck Only to the file editor commit dialog', () => {
  const pathname = '/stellar/stellar-docs/edit/main/docs/getting-started.mdx';
  const app = setup({ pathname, submit: 'Commit changes', commit: true });
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.enhancers[0].title, 'Spellcheck Only');
  assert.equal(app.confirmationBindings.length, 1);
  assert.deepEqual(app.actions.children.map((node) => node.className), [
    'fractured-spellcheck-enhancer',
  ]);
  assert.equal(setup({ pathname, submit: 'Commit changes' }).enhancers.length, 0);
  assert.equal(setup({
    pathname: '/stellar/stellar-docs/pull/1', submit: 'Commit changes', commit: true,
  }).enhancers.length, 0);
});

test('adds spellcheck to file deletion commits, including standalone forms', () => {
  const pathname = '/example/repo/delete/main/docs/obsolete.md';
  for (const submit of ['Commit changes', 'Propose changes', 'Delete file']) {
    for (const deletionForm of [false, true]) {
      const app = setup({ pathname, submit, commit: true, deletionForm });
      assert.equal(app.enhancers.length, 1, submit);
      assert.equal(app.enhancers[0].title, 'Spellcheck Only');
      assert.deepEqual(app.actions.children.map(node => node.className), ['fractured-spellcheck-enhancer']);
      app.events['turbo:load']();
      assert.equal(app.enhancers.length, 1);
    }
  }
  assert.equal(setup({ pathname, submit: 'Delete file' }).enhancers.length, 0);
  assert.equal(setup({
    pathname: '/example/repo/edit/main/docs/obsolete.md', submit: 'Delete file', commit: true,
  }).enhancers.length, 0);
});

test('supports new inline review comments and review submissions', () => {
  for (const submit of ['Add single comment', 'Start a review', 'Submit review', 'Reply']) {
    const app = setup({
      pathname: '/pony-factor/fractured-GH/pull/51/files',
      submit,
      bodySelector: 'textarea[name="pull_request_review[body]"]',
    });
    assert.equal(app.enhancers.length, 1, submit);
  }
});

test('adds one spellcheck control for two comment actions sharing a form', () => {
  const app = setup({
    pathname: '/pony-factor/fractured-GH/pull/51',
    submit: 'Comment',
    secondSubmit: 'Submit review',
  });
  assert.equal(app.enhancers.length, 1);
});

test('supports a PR textarea without known comment-specific attributes', () => {
  const app = setup({
    pathname: '/pony-factor/fractured-GH/pull/51',
    bodySelector: 'textarea[data-target="markdown-editor.input"]',
  });
  assert.equal(app.enhancers.length, 1);
});

test('preserves spellcheck on issue title and description drafts', () => {
  const app = setup({
    pathname: '/pony-factor/fractured-GH/issues/new',
    submit: 'Submit new issue',
    draft: true,
  });
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.enhancers[0].title, 'Spellcheck title and body; generate a title if blank');
});

test('supports a structured issue form with one template-specific textarea', () => {
  const app = setup({
    pathname: '/brave/brave-browser/issues/new',
    search: '?template=05_feature_request.yml',
    submit: 'Create',
    issueForm: true,
    bodySelector: 'textarea[id="issue-form-description"]',
  });
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.enhancers[0].title, 'Spellcheck title and body; generate a title if blank');
  app.events['turbo:load']();
  assert.equal(app.enhancers.length, 1);
});

test('does not guess which textarea to proofread in a multi-field issue form', () => {
  const app = setup({
    pathname: '/brave/brave-browser/issues/new',
    search: '?template=bug.yaml',
    submit: 'Create',
    issueForm: true,
    multipleTextareas: true,
  });
  assert.equal(app.enhancers.length, 0);
});

test('adds spellcheck to an existing issue comment', () => {
  const issue = setup({ pathname: '/pony-factor/fractured-GH/issues/51' });
  assert.equal(issue.enhancers.length, 1);
  assert.equal(issue.enhancers[0].title, 'Spellcheck this comment');
  issue.events['turbo:load']();
  assert.equal(issue.enhancers.length, 1);
});

test('adds spellcheck beside Comment on a Gist permalink', () => {
  const app = setup({
    hostname: 'gist.github.com',
    pathname: '/octocat/0123456789abcdef0123456789abcdef',
    search: '?permalink_comment_id=123',
    publishedControls: true,
  });
  app.events['turbo:load']();
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.enhancers[0].title, 'Spellcheck this comment');
  assert.deepEqual(app.actions.children, app.enhancers);
  assert.deepEqual(app.form.children.map(node => node.className || node.textContent), [
    'fractured-spellcheck-actions', 'Comment',
  ]);
});

test('does not enhance Gist editing or GitHub paths shaped like Gist permalinks', () => {
  const pathname = '/octocat/0123456789abcdef0123456789abcdef';
  assert.equal(setup({ hostname: 'gist.github.com', pathname: `${pathname}/edit` }).enhancers.length, 0);
  assert.equal(setup({ pathname }).enhancers.length, 0);
});

test('adds spellcheck to the comment composer in a GitHub Projects issue pane', () => {
  for (const owner of ['users/JFWooten4', 'orgs/pony-factor']) {
    const app = setup({
      pathname: `/${owner}/projects/1/views/1`,
      search: '?pane=issue&itemId=301917219&issue=JFWooten4%7Cagenda%7C35',
      publishedControls: true,
    });
    assert.equal(app.enhancers.length, 1, owner);
    assert.equal(app.enhancers[0].title, 'Spellcheck this comment');
  }
});

test('does not add comment spellcheck to other project views', () => {
  const pathname = '/users/JFWooten4/projects/1/views/1';
  for (const search of ['', '?pane=info&issue=JFWooten4%7Cagenda%7C35', '?pane=issue&itemId=301917219']) {
    assert.equal(setup({ pathname, search }).enhancers.length, 0, search);
  }
});

test('adds spellcheck to comments and threaded replies on GitHub Discussions', () => {
  for (const pathname of ['/pony-factor/fractured-GH/discussions/51', '/orgs/community/discussions/193037']) {
    for (const submit of ['Comment', 'Reply']) {
      const app = setup({ pathname, submit, bodySelector: 'textarea', publishedControls: true });
      assert.equal(app.enhancers.length, 1, `${pathname} ${submit}`);
      assert.equal(app.enhancers[0].title, 'Spellcheck this comment');
    }
  }
});

test('does not add comment-only spellcheck to unrelated pages or actions', () => {
  const unrelated = setup({ pathname: '/pony-factor/fractured-GH/discussions/categories/general' });
  const cancel = setup({ pathname: '/pony-factor/fractured-GH/pull/51', submit: 'Cancel' });
  const close = setup({ pathname: '/pony-factor/fractured-GH/issues/51', submit: 'Close with comment' });
  assert.equal(unrelated.enhancers.length, 0);
  assert.equal(cancel.enhancers.length, 0);
  assert.equal(close.enhancers.length, 0);
});

test('never adds draft controls to published comment headers or their reply menus', () => {
  const app = setup({ pathname: '/pony-factor/fractured-GH/pull/51', publishedControls: true });
  assert.equal(app.enhancers.length, 1, 'only the actual composer is enhanced');
  app.events['turbo:load']();
  assert.equal(app.enhancers.length, 1);
});

test('groups image and spellcheck controls with the same gap as the native toolbar', () => {
  const app = setup({ pathname: '/pony-factor/fractured-GH/pull/51', toolbarLayout: 'flex' });
  assert.deepEqual(app.actions.children.map(node => node.className), [
    'fractured-rounded-image-button',
    'fractured-spellcheck-enhancer',
  ]);
  assert.equal(app.actions.style.gap, '12px');
  assert.equal(app.actions.style.marginInlineEnd, '0', 'the parent flex gap already separates submit');
});

test('keeps the image, spellcheck, and Comment buttons on one right-aligned row', () => {
  const app = setup({ pathname: '/pony-factor/fractured-GH/pull/51' });
  assert.equal(app.actions.className, 'fractured-spellcheck-actions');
  assert.equal(app.actions.style.marginInlineEnd, '0');
  assert.match(app.form.className, /fractured-spellcheck-submit-row/);
  assert.deepEqual(app.form.children.map(node => node.className || node.textContent), [
    'fractured-spellcheck-actions', 'Comment',
  ]);
  assert.match(source, /\.fractured-spellcheck-submit-row \{[^}]*flex-wrap: nowrap;[^}]*justify-content: flex-end;/s);
});

test('preserves the native gap when the GitHub composer already uses flex', () => {
  const app = setup({ pathname: '/pony-factor/fractured-GH/pull/51', toolbarLayout: 'flex' });
  assert.equal(app.form.style.columnGap, '12px');
  assert.equal(app.actions.style.gap, '12px');
  assert.match(app.form.className, /fractured-spellcheck-submit-row/);
});

test('adds vertical spacing without reflowing complex GitHub footers', () => {
  const app = setup({
    pathname: '/pony-factor/fractured-GH/pull/51', otherFooterContent: true,
  });
  assert.doesNotMatch(app.form.className, /fractured-spellcheck-submit-row/);
  assert.match(app.actions.className, /fractured-spellcheck-actions--stacked/);
  assert.match(source, /\.fractured-spellcheck-actions--stacked \{[^}]*margin-block-end: 8px;/s);
});

test('spellcheck results fit the editor width without floating above the page', () => {
  const panelStyle = source.split('#${SIDEBAR_ID} {')[1]?.split('}')[0];
  assert.match(panelStyle, /width: 100%;/);
  assert.doesNotMatch(panelStyle, /position:|z-index:/);
  assert.ok(source.includes('max-height: min(40vh, 24rem);'));
  assert.ok(source.includes('font-size: clamp(14px, 1.05vw, 16px);'));
  assert.ok(source.includes('font: clamp(13px, .94vw, 15px)/1.5'));
});

test('spellcheck Undo action is a legible rounded pill', () => {
  const undoStyle = source.split('.fractured-spellcheck-undo {')[1]?.split('}')[0];
  assert.ok(undoStyle, 'Undo styling must exist');
  assert.ok(undoStyle.includes('border-radius: 999px;'));
  assert.ok(undoStyle.includes('font-size: 14px;'));
  assert.ok(undoStyle.includes('padding: 5px 14px;'));
});


test('offers context-based title generation only in the Apply suggestion commit dialog on a PR', () => {
  const pathname = '/stellar/stellar-docs/pull/2398';
  const app = setup({ pathname, submit: 'Commit changes', commit: true, suggestion: true });
  assert.equal(app.enhancers.length, 1);
  assert.equal(app.enhancers[0].title, 'Generate commit title from the review suggestion and PR context');
  assert.equal(app.confirmationBindings.length, 0, 'suggestions require explicit generation even in Ludicrous Mode');
  assert.equal(app.actions.children.length, 1);
  assert.equal(setup({ pathname, submit: 'Commit changes', commit: true }).enhancers.length, 0);
});

test('only the pull request Submit review action allows a blank body', () => {
  const pathname = '/pony-factor/fractured-GH/pull/51/files';
  const app = setup({ pathname, submit: 'Submit review' });
  assert.equal(app.confirmationBindings[0].allowBlankBody, true);
  assert.equal(setup({ pathname, submit: 'Comment' }).confirmationBindings[0].allowBlankBody, false);
});
