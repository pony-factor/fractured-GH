const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../../../features/writing/spellcheck/chatgpt-bridge.js'), 'utf8')
  .replace('const COMPOSER_TIMEOUT_MS = 30000;', 'const COMPOSER_TIMEOUT_MS = 1;')
  .replace('await pause(250);\n        await closeBridgeTab();', 'await pause(0);\n        await closeBridgeTab();')
  .replace(/  void run\(\)\.catch\([\s\S]*?\n  \}\);(?=\n\}\)\(\);)/, '  globalThis.bridge = { run, writeJob, buildPrompt, shouldGenerateTitle, needsShortTitleEmoji };');

function harness({ getError, setError, invalidateOnSet = false, composerFixture } = {}) {
  const writes = [];
  const warnings = [];
  const messages = [];
  let runtimeId = 'active-extension';
  const chrome = {
    runtime: {
      get id() { return runtimeId; },
      async sendMessage(message) { messages.push(message); },
    },
    storage: {
      local: {
        async get() {
          if (getError) {
            if (/Extension context invalidated/.test(getError.message)) runtimeId = '';
            throw getError;
          }
          return { fracturedSpellcheckJobV1: {
            id: 'test-job', status: 'pending', original: composerFixture
              ? { title: 'Fix teh draft', body: 'Correct thiss.' } : { title: '', body: '' },
          } };
        },
        async set(value) {
          writes.push(value);
          if (invalidateOnSet) runtimeId = '';
          if (setError) throw setError;
        },
      },
    },
  };
  const ctx = {
    URL,
    chrome,
    location: { href: 'https://chatgpt.com/c/example?fractured-spellcheck=test-job' },
    document: { querySelector() { return null; } },
    window: { setTimeout, clearTimeout },
    console: { warn: (...args) => warnings.push(args), error: (...args) => warnings.push(args) },
    ...composerFixture,
  };
  vm.runInNewContext(script, ctx, { filename: 'spellcheck-chatgpt-bridge.js' });
  assert.ok(ctx.bridge, 'test bridge exports expected functions');
  return { ...ctx.bridge, writes, warnings, messages, invalidate: () => { runtimeId = ''; } };
}

for (const acceptMentionPaste of [false, true]) {
  test(acceptMentionPaste
    ? 'pastes the app mention and sends from the remounted composer without a picker suggestion'
    : 'falls back to the picker and sends from the remounted composer when mention paste is rejected', async () => {
    const calls = [];
    const messages = [];
    const node = (attributes = {}) => ({
      getClientRects: () => [{}],
      getAttribute: (name) => attributes[name] ?? null,
      closest: () => null,
    });
    const chip = node({ 'app-mention-display-name': 'Spellcheck Only' });
    const send = {
      ...node({ 'data-testid': 'send-button', 'aria-label': 'Send prompt' }),
      click() {
        calls.push('send');
        assert.match(current.innerText, /"title":"Fix teh draft"/);
        messages.push({ innerText: '{"title":"Fix the draft","body":"Correct this."}' });
      },
    };
    const clipboardSend = {
      ...node({ 'aria-label': 'Send from Clipboard' }),
      id: 'ghrc-clipboard-send',
      click() { assert.fail('the extension clipboard control must not submit the prompt'); },
    };
    const form = {
      querySelectorAll(selector) {
        if (selector.includes('app-mention')) return current === replacement ? [chip] : [];
        if (selector.includes('send-button')) return [send];
        if (selector.includes('aria-label^="Send"')) return [clipboardSend, send];
        return [];
      },
    };
    function editor() {
      return {
        children: [], innerText: '', isContentEditable: true,
        closest: () => form,
        isConnected: true,
        contains(node) { return node === this; },
        dispatchEvent(event) {
          assert.equal(event.type, 'paste');
          assert.match(event.clipboardData.getData('text/html'), /app-mention-path="app:\/\/plugin_43d792ea86848191ab2ffc62c8fcd3c7"/);
          assert.doesNotMatch(event.clipboardData.getData('text/html'), /app-mention-icon=/);
          assert.equal(event.clipboardData.getData('text/plain'), 'Spellcheck Only ');
          calls.push('paste');
          if (acceptMentionPaste) current = replacement;
        },
        querySelectorAll: () => [],
        focus() { assert.equal(this, current); },
      };
    }
    const replacement = editor();
    let current = editor();
    let append = false;
    const row = {
      ...node(),
      textContent: 'Spellcheck OnlyCorrect spelling',
      querySelector: () => ({ textContent: 'Spellcheck Only' }),
      click() { calls.push('activate'); current = replacement; },
    };
    const bridge = harness({ composerFixture: {
      HTMLTextAreaElement: class {},
      HTMLInputElement: class {},
      DataTransfer: class {
        data = new Map();
        setData(type, value) { this.data.set(type, value); }
        getData(type) { return this.data.get(type); }
      },
      ClipboardEvent: class {
        constructor(type, options) { this.type = type; Object.assign(this, options); }
      },
      MutationObserver: class { observe() {} disconnect() {} },
      fracturedSpellcheckLinks: {
        protect: (original) => ({ masked: original }),
        restore: (_draft, result) => result,
      },
      document: {
        documentElement: {},
        querySelector: () => current,
        querySelectorAll(selector) {
          if (selector.includes('data-message-author-role')) return messages;
          if (!acceptMentionPaste && selector.includes('data-mention-list-scroll-area') && current.innerText === '@Spellcheck Only') {
            return [{ ...node(), querySelectorAll: () => [row] }];
          }
          return [];
        },
        createRange: () => ({
          selectNodeContents() { append = false; },
          collapse() { append = true; },
        }),
        execCommand(_command, _ui, text) {
          current.innerText = append ? current.innerText + text : text;
        },
      },
      window: {
        getSelection: () => ({ anchorNode: current, removeAllRanges() {}, addRange() {} }),
        setTimeout(callback, ms) { return setTimeout(callback, ms === 120000 ? ms : 0); },
        clearTimeout,
      },
    } });
    await bridge.run();
    assert.deepEqual(calls, acceptMentionPaste ? ['paste', 'send'] : ['paste', 'activate', 'send']);
    assert.equal(bridge.writes[0].fracturedSpellcheckJobV1.result?.body, 'Correct this.');
  });
}

test('writes pending job updates normally while the extension is active', async () => {
  const bridge = harness();
  assert.equal(await bridge.writeJob({ status: 'complete' }), true);
  assert.equal(bridge.writes[0].fracturedSpellcheckJobV1.status, 'complete');
});

test('skips storage writes when extension context is already invalidated', async () => {
  const bridge = harness();
  bridge.invalidate();
  assert.equal(await bridge.writeJob({ status: 'complete' }), false);
  assert.equal(bridge.writes.length, 0);
});

test('suppresses invalidation during storage write without an unhandled rejection', async () => {
  const bridge = harness({
    invalidateOnSet: true,
    setError: new Error('Extension context invalidated.'),
  });
  assert.equal(await bridge.writeJob({ status: 'complete' }), false);
  assert.equal(bridge.warnings.length, 0);
});

test('handles invalidation before the initial job read', async () => {
  const bridge = harness({ getError: new Error('Extension context invalidated.') });
  await assert.doesNotReject(bridge.run());
  assert.equal(bridge.writes.length, 0);
  assert.equal(bridge.messages.length, 0);
  assert.equal(bridge.warnings.length, 0);
});

test('does not retry an invalidated write while handling a failed spellcheck', async () => {
  const bridge = harness({
    invalidateOnSet: true,
    setError: new Error('Extension context invalidated.'),
  });
  await assert.doesNotReject(bridge.run());
  assert.equal(bridge.writes.length, 1);
  assert.equal(bridge.messages.length, 0);
  assert.equal(bridge.warnings.length, 0);
});

test('records an ordinary composer failure and closes the helper tab', async () => {
  const bridge = harness();
  await assert.doesNotReject(bridge.run());
  assert.equal(bridge.writes[0].fracturedSpellcheckJobV1.status, 'error');
  assert.match(bridge.writes[0].fracturedSpellcheckJobV1.error, /composer was not available/);
  assert.equal(bridge.messages.length, 1);
});

test('keeps unrelated storage failures visible without a rejected run promise', async () => {
  const bridge = harness({ setError: new Error('Storage quota reached') });
  await assert.doesNotReject(bridge.run());
  assert.equal(bridge.writes.length, 1);
  assert.equal(bridge.warnings.length, 1);
  assert.match(bridge.warnings[0][0], /could not save/);
});

test('logs initial non-invalidation read failures without trying to write an unknown job', async () => {
  const bridge = harness({ getError: new Error('Temporary storage failure') });
  await assert.doesNotReject(bridge.run());
  assert.equal(bridge.writes.length, 0);
  assert.equal(bridge.warnings.length, 1);
  assert.match(bridge.warnings[0][0], /could not load/);
});

// Streaming response regression coverage introduced by PR #53.
function setup({ modern = false } = {}) {
  let onMutation;
  let onTimeout;
  let disconnected = false;
  let cleared = false;
  const messages = [];
  const context = {
    URL,
    location: { href: 'https://chatgpt.com/?fractured-spellcheck=test' },
    document: {
      documentElement: {},
      querySelectorAll: selector => selector.includes('data-message-author-role')
        ? (modern ? [] : messages)
        : (modern ? messages.map(parentElement => ({ parentElement })) : []),
    },
    window: {
      setTimeout(callback) { onTimeout = callback; return 1; },
      clearTimeout() { cleared = true; },
    },
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() {}
      disconnect() { disconnected = true; }
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../../../features/writing/spellcheck/chatgpt-bridge.js'), 'utf8')
    .replace(/  void run\(\)\.catch\([\s\S]*?\n  \}\);(?=\n\}\)\(\);)/, '  globalThis.waitForResponse = waitForResponse;'), context);
  return {
    wait: context.waitForResponse,
    messages,
    mutate: () => onMutation(),
    timeout: () => onTimeout(),
    cleaned: () => disconnected && cleared,
  };
}

test('collects a completed streamed result without a polling timer firing', async () => {
  const app = setup();
  app.messages.push({ innerText: 'Earlier answer' });
  const result = app.wait(1);
  app.messages.push({ innerText: '{"title":"","body":"Cor' });
  app.mutate();
  let finished = false;
  result.then(() => { finished = true; });
  await Promise.resolve();
  assert.equal(finished, false, 'partial JSON must not be applied');
  app.messages[1].innerText = '{"title":"","body":"Corrected comment."}';
  app.mutate();
  assert.equal(await result, app.messages[1].innerText);
  assert.equal(app.cleaned(), true);
});

test('collects a response already present when observation starts', async () => {
  const app = setup();
  app.messages.push({ innerText: '{"title":"","body":"Done."}' });
  assert.equal(await app.wait(0), app.messages[0].innerText);
  assert.equal(app.cleaned(), true);
});

test('reads responses identified by the current conversation-role heading', async () => {
  const app = setup({ modern: true });
  const result = app.wait(0);
  app.messages.push({ innerText: 'ChatGPT said:\n{"title":"","body":"Corrected."}\nCopy' });
  app.mutate();
  assert.equal(await result, app.messages[0].innerText);
  assert.equal(app.cleaned(), true);
});

test('reports a timeout when no valid response arrives', async () => {
  const app = setup();
  const result = app.wait(0);
  app.timeout();
  await assert.rejects(result, /did not return a response in time/);
});

test('generates a title only when a draft has no title but has a body', () => {
  const bridge = harness();
  const untitled = { kind: 'draft', original: { title: '  ', body: '## Summary\nFix the image picker.' } };
  assert.equal(bridge.shouldGenerateTitle(untitled), true);
  const prompt = bridge.buildPrompt(untitled);
  assert.match(prompt, /Generate a title and proofread/);
  assert.match(prompt, /title is blank: generate a concise/);
  assert.match(prompt, /Preserve every fractured-pending-image: placeholder/);
  assert.match(prompt, /"title" and "body"/);
});

test('preserves spellcheck-only instructions for titled drafts and comments', () => {
  const bridge = harness();
  for (const job of [
    { kind: 'draft', original: { title: 'Existing title', body: 'Bodi' } },
    { kind: 'comment', original: { title: '', body: 'Commment text' } },
    { kind: 'commit', original: { title: '', body: 'Committ description' } },
    { kind: 'draft', original: { title: '', body: '   ' } },
  ]) {
    assert.equal(bridge.shouldGenerateTitle(job), false);
    const prompt = bridge.buildPrompt(job);
    assert.match(prompt, /Correct spelling, capitalization, punctuation, and grammar only/);
    assert.doesNotMatch(prompt, /title is blank: generate/);
  }
});

test('treats six-word GitHub titles as short inputs even when their bodies are long', () => {
  const bridge = harness();
  const job = {
    kind: 'draft',
    original: {
      title: 'Add silent support for video IDs',
      body: 'A long explanation of how the code now handles bare identifiers rather than URLs, without changing the user interface.',
    },
  };
  assert.equal(bridge.needsShortTitleEmoji(job), true);
  const prompt = bridge.buildPrompt(job);
  assert.match(prompt, /The existing title has six words or fewer/);
  assert.match(prompt, /corrected title MUST start with exactly one professional emoji/);
  assert.match(prompt, /even when the body is long/);
  assert.match(prompt, /Preserve an existing leading emoji rather than duplicating it/);
  assert.match(prompt, /"title":"Add silent support for video IDs"/);
});

test('does not request a new emoji for longer titles or for comments', () => {
  const bridge = harness();
  const longJob = { kind: 'draft', original: { title: 'Add silent support for individual YouTube video IDs', body: 'Details.' } };
  assert.equal(bridge.needsShortTitleEmoji(longJob), false);
  assert.match(bridge.buildPrompt(longJob), /Do not add a new emoji to titles longer than six words/);

  const commentJob = { kind: 'comment', original: { title: '', body: 'Fix this typo' } };
  assert.equal(bridge.needsShortTitleEmoji(commentJob), false);
  assert.doesNotMatch(bridge.buildPrompt(commentJob), /corrected title MUST start with exactly one professional emoji/);
});

test('keeps existing emojis and applies the same short-title rule to generated titles', () => {
  const bridge = harness();
  const existingJob = { kind: 'draft', original: { title: '🐛 Fix video ID parsing', body: 'Details.' } };
  assert.equal(bridge.needsShortTitleEmoji(existingJob), true);
  assert.match(bridge.buildPrompt(existingJob), /Preserve an existing leading emoji rather than duplicating it/);

  const untitledJob = { kind: 'draft', original: { title: '', body: 'Fix video ID parsing.' } };
  assert.equal(bridge.needsShortTitleEmoji(untitledJob), false);
  assert.match(bridge.buildPrompt(untitledJob), /if it has six words or fewer, prefix exactly one professional emoji/);
});


test('allows plugin formatting of visible discussion URLs without relaxing protected markers', () => {
  const bridge = harness();
  const job = { kind: 'comment', original: { title: '', body: 'https://github.com/orgs/community/discussions/193037' } };
  const prompt = bridge.buildPrompt(job);
  assert.match(prompt, /Protected raw links must remain raw/);
  assert.match(prompt, /Spellcheck it as ordinary prose without changing the markers, URL, or reference identifier/);
  assert.match(prompt, /Apply the Spellcheck Only plugin’s link-label formatting rules/);
  assert.match(prompt, /exact original URL as the Markdown destination/);
  assert.match(prompt, /Do not apply this exception to any protected marker/);
});


test('generates a suggestion commit title from review context instead of spellchecking the default filename', () => {
  const bridge = harness();
  const job = {
    kind: 'commit', original: { title: 'Update docs/headers.mdx', body: 'Keep my description' },
    suggestionContext: { pullRequest: 'https://github.com/stellar/stellar-docs/pull/2398',
      title: 'Separate Ledgers page into entries and headers',
      review: 'Doxie: Drop the new LedgerHeader claim',
      suggestedDiff: '-The hashes reference an earlier ledger’s XDR-encoded LedgerHeader.' },
  };
  assert.equal(bridge.shouldGenerateTitle(job), true);
  const prompt = bridge.buildPrompt(job);
  assert.match(prompt, /Generate a new Git commit title/);
  assert.match(prompt, /Drop the new LedgerHeader claim/);
  assert.match(prompt, /Suggested diff|suggestedDiff/);
  assert.match(prompt, /unrelated PR changes/);
  assert.match(prompt, /extended description will be preserved/);
  assert.equal(bridge.shouldGenerateTitle({ ...job, suggestionContext: undefined }), false);
});
