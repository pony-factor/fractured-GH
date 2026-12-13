const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const root = path.join(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "features/commits/web-squash-formatter.js"), "utf8");
const context = vm.createContext({
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
  HTMLInputElement: class {},
  HTMLTextAreaElement: class {},
  Event: class { constructor(type) { this.type = type; } },
  document: { addEventListener() {}, querySelectorAll() { return []; } },
  window: { addEventListener() {} },
  chrome: { storage: {
    onChanged: { addListener() {} },
    local: { get: async defaults => defaults },
  } },
});
vm.runInContext(source.replace(/\}\)\(\);\s*$/, "globalThis.helpers = { squashTitle, squashBody, mergeFields, prTitle, apply, applyAutomatically, configure, captureSquashClick, confirmAutomatically }; \n})();"), context);
const { squashTitle, squashBody, mergeFields, apply } = context.helpers;

test("preserves the exact PR title and appends its number once", () => {
  assert.equal(squashTitle("🖌️ Improve controls", 45), "🖌️ Improve controls (#45)");
  assert.equal(squashTitle("🖌️ Improve controls (#45)", 45), "🖌️ Improve controls (#45)");
});

test("formats chronological subjects, descriptions, sync filtering and unique co-authors", () => {
  const body = [
    "* 🐛 Fix panel layout",
    "    Protect narrow windows.",
    "* 🔄 Sync brach to main",
    "* 🧪 Add regression coverage",
    "",
    "Co-authored-by: Alice <alice@example.com>",
    "Co-authored-by: Codex <noreply@openai.com>",
  ].join("\n");
  assert.equal(squashBody(body, { webSquashFilterSync: true }), [
    "- 🐛 Fix panel layout",
    "    Protect narrow windows.",
    "- 🧪 Add regression coverage",
    "",
    "__________",
    "",
    "Co-authored-by: Alice <alice@example.com>",
    "Co-authored-by: Codex <noreply@openai.com>",
  ].join("\n"));
});

test("can omit bullets only if all retained subjects start with emoji", () => {
  const prefs = { webSquashFilterSync: true, webSquashOmitEmojiBullets: true, webSquashSeparator: "hyphens" };
  const result = squashBody("- 🐛 Fix toolbar\n- 🧪 Cover edge cases", prefs);
  assert.equal(result, "🐛 Fix toolbar\n\n🧪 Cover edge cases");
  assert.ok(!result.includes("- 🐛"));
  assert.match(squashBody("- 🐛 Fix toolbar\n- Add tests", prefs), /^- 🐛 Fix toolbar\n- Add tests/);
});

test("keeps sync entries when filtering is disabled and supports no separator", () => {
  const result = squashBody("- 🔄 Sync branch to main\n- 🐛 Fix a bug",
    { webSquashFilterSync: false, webSquashSeparator: "none" });
  assert.equal(result, "- 🔄 Sync branch to main\n- 🐛 Fix a bug");
  assert.ok(!result.includes("__________"));
});

test("does not reinterpret manually authored messages as commit lists", () => {
  assert.equal(squashBody("A PR description with no commit list."), null);
  assert.equal(squashBody("## Summary\n- Add a feature"), null);
  assert.equal(squashBody(""), null);
});

test("formats GitHub's interleaved trailers and unindented commit descriptions", () => {
  const result = squashBody([
    "* 🔩 Share signing identity", "", "Co-authored-by: ChatGPT 6 <noreply@openai.com>", "",
    "* 🧪 Cover signing", "", "Keep author and committer separate.", "",
    "Co-authored-by: ChatGPT 6 <noreply@openai.com>", "",
    "* 🔄 Sync brach to main", "", "Resolve conflicts.", "",
    "Co-authored-by: Alice <alice@example.com>",
  ].join("\n"));
  assert.equal(result, [
    "- 🔩 Share signing identity", "- 🧪 Cover signing",
    "    Keep author and committer separate.", "", "__________", "",
    "Co-authored-by: Alice <alice@example.com>",
    "Co-authored-by: ChatGPT 6 <noreply@openai.com>",
  ].join("\n"));
});

test("puts human co-authors before automated credits and preserves first-seen order", () => {
  const body = [
    "- 🐛 Fix formatting",
    "Co-authored-by: ChatGPT 6.2 <noreply@openai.com>",
    "Co-authored-by: John Wooten <60260750+JFWooten4@users.noreply.github.com>",
    "Co-authored-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>",
    "Co-authored-by: Alice <alice@example.com>",
    "Co-authored-by: Codex (Web) <noreply@openai.com>",
    "Co-authored-by: John Wooten <60260750+JFWooten4@users.noreply.github.com>",
  ].join("\n");
  const formatted = squashBody(body);
  assert.equal(formatted, [
    "- 🐛 Fix formatting", "", "__________", "",
    "Co-authored-by: John Wooten <60260750+JFWooten4@users.noreply.github.com>",
    "Co-authored-by: Alice <alice@example.com>",
    "Co-authored-by: ChatGPT 6.2 <noreply@openai.com>",
    "Co-authored-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>",
    "Co-authored-by: Codex (Web) <noreply@openai.com>",
  ].join("\n"));
  assert.equal(squashBody(formatted), formatted);
});

test("does not invent Codex co-authorship when no source commits credit it", () => {
  const body = "- 🌱 Add constituency quotations\n- ✒️ Add reply-intent prompts";
  assert.equal(squashBody(body), body);
  assert.equal(squashBody(body + "\n\n__________"), body);
  assert.doesNotMatch(squashBody(body), /Co-authored-by|noreply@openai.com/i);
});

test("keeps explicitly supplied Codex Web and ChatGPT credits distinct and stable", () => {
  const body = [
    "- 🐛 Fix formatting",
    "",
    "Co-authored-by: Codex (Web) <noreply@openai.com>",
    "Co-authored-by: ChatGPT 6 <noreply@openai.com>",
    "Co-authored-by: Codex (Web) <noreply@openai.com>",
  ].join("\n");
  const formatted = squashBody(body);
  assert.equal(formatted, [
    "- 🐛 Fix formatting", "", "__________", "",
    "Co-authored-by: Codex (Web) <noreply@openai.com>",
    "Co-authored-by: ChatGPT 6 <noreply@openai.com>",
  ].join("\n"));
  assert.equal(squashBody(formatted), formatted);
});

for (const [label, shouldFormat] of [
  ["Confirm squash and merge", true],
  ["Confirm bypass rules and merge (squash)", true],
  ["Confirm bypass rules and merge (merge)", false],
  ["Confirm bypass rules and merge (rebase)", false],
]) {
  test(`wand ${shouldFormat ? "formats" : "ignores"} ${label}`, () => {
    const originalBody = "* 🌱 Add quote file\n* ✒️ Add prompts";
    const title = { value: "Old commit title", dispatchEvent() {} };
    const body = { value: originalBody, dispatchEvent() {} };
    context.location = { pathname: "/JFWooten4/stellar-tokenization-policy-drafting/pull/3" };
    context.document.querySelectorAll = () => [{ textContent: "✒️ Add constituency quotations and reply-intent prompts", closest() { return null; } }];
    const scope = {
      querySelector(selector) { return selector === "#merge_title_field" ? title : body; },
      querySelectorAll(selector) { return selector.includes("button")
        ? [{ textContent: label }] : [title, body]; },
    };
    const status = {};
    const check = { hidden: true };
    apply(scope, status, check);
    assert.equal(title.value, shouldFormat
      ? "✒️ Add constituency quotations and reply-intent prompts (#3)" : "Old commit title");
    assert.equal(body.value, shouldFormat ? "- 🌱 Add quote file\n- ✒️ Add prompts" : originalBody);
    if (shouldFormat) assert.match(status.textContent, /formatting applied/i);
    else assert.equal(status.textContent, undefined);
    assert.equal(check.hidden, !shouldFormat);
    if (shouldFormat) {
      check.hidden = true;
      apply(scope, status, check);
      assert.equal(check.hidden, false);
    }
  });
}

test("reads the React PR heading when legacy title selectors are absent", () => {
  context.document.querySelectorAll = selector => selector === "h1"
    ? [{ textContent: "🔩 Share signing identity - # 681", closest() { return null; } }] : [];
  assert.equal(context.helpers.prTitle(681), "🔩 Share signing identity");
});

test("ignores the confirmation dialog heading even when it precedes the PR heading", () => {
  const modal = { textContent: "Confirm merge", closest() { return {}; } };
  const heading = { textContent: "🐝 Support local-only commits (#724)", closest() { return null; } };
  context.document.querySelectorAll = selector => selector === "h1" ? [modal, heading] : [modal];
  assert.equal(context.helpers.prTitle(724), "🐝 Support local-only commits (#724)");
  context.document.querySelectorAll = () => [modal];
  assert.equal(context.helpers.prTitle(724), "");
});

test("merge-specific preferences are wired and disabled until opted in", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const scripts = manifest.content_scripts[0].js;
  assert.ok(scripts.includes("features/commits/web-squash-formatter.js"));
  const background = fs.readFileSync(path.join(root, "background.js"), "utf8");
  const options = fs.readFileSync(path.join(root, "options.html"), "utf8");
  const controller = fs.readFileSync(path.join(root, "options.js"), "utf8");
  assert.match(background, /webSquashFormattingEnabled: false/);
  for (const key of ["webSquashFormattingEnabled", "webSquashOmitEmojiBullets",
    "webSquashFilterSync", "webSquashSeparator"]) {
    assert.match(controller, new RegExp(key + ": "));
  }
  for (const id of ["web-squash-formatting-enabled", "web-squash-omit-emoji-bullets",
    "web-squash-filter-sync", "web-squash-separator"]) {
    assert.ok(options.includes('id="' + id + '"'));
  }
  for (const feature of ["message-simplifier.js", "title-emojis.js"]) {
    const content = fs.readFileSync(path.join(root, "features/commits", feature), "utf8");
    assert.match(content, /isManagedSquash\(field\)/);
  }
  assert.match(source, /button\.type = "button"/);
  assert.match(background, /ludicrousMode: false/);
  assert.doesNotMatch(source, /requestSubmit\s*\(/);
  assert.deepEqual(source.match(/\b\w+\.click\(\)/g), ["confirm.click()"]);
});


test("React merge fields use Commit message as title and Extended description as body", () => {
  const field = (label, value) => ({ value, labels: [{ textContent: label }], getAttribute() { return null; } });
  const title = field("Commit message", "Original commit (#640)");
  const body = field("Extended description", "Description and attribution");
  const scope = { querySelector() { return null; }, querySelectorAll() { return [title, body]; } };
  const result = context.helpers.mergeFields(scope);
  assert.equal(result.title, title);
  assert.equal(result.body, body);
});

test("single-commit prose and credits survive applying the exact PR title", () => {
  const description = "Show live merge progress.\n\nCo-authored-by: Codex <noreply@openai.com>";
  const title = { value: "🖌️ Show live progress (#640)", getAttribute() { return null; } };
  const body = { value: description, getAttribute() { return null; } };
  context.location = { pathname: "/pony-factor/sweetiebot-SCM/pull/640" };
  context.document.querySelectorAll = () => [{ textContent: "🖌️ Show live progress", closest() { return null; } }];
  const scope = {
    querySelector(selector) { return selector === "#merge_title_field" ? title : body; },
    querySelectorAll(selector) { return selector.includes("button")
      ? [{ textContent: "Confirm squash and merge" }] : [title, body]; },
  };
  const status = {};
  const check = { hidden: true };
  context.helpers.apply(scope, status, check);
  assert.equal(check.hidden, false);
  assert.equal(body.value, description);
  assert.match(status.textContent, /Description preserved/);
});
test("the formatter uses one named actions wrapper and preserves the native grid", () => {
  assert.match(source, /const ACTIONS = "data-fractured-squash-format-actions"/);
  assert.match(source, /actions\.setAttribute\(ACTIONS, ""\)/);
  assert.match(source, /actions\.style\.display = "inline-grid"/);
  assert.match(source, /check\.hidden = true/);
  assert.match(source, /check\.style\.color = "var\(--fgColor-success, #1a7f37\)"/);
  assert.match(source, /button\.append\(check\)/);
  assert.match(source, /button\.closest\("\[" \+ ACTIONS \+ "\]"\)/);
  assert.match(source, /actions\.replaceWith\(\.\.\.actions\.childNodes\)/);
});


test("Ludicrous Mode applies the wand once per squash draft without a merge intent", () => {
  const title = { value: "Old title", dispatchEvent() {} };
  const body = { value: "* 🐛 Fix layout", dispatchEvent() {} };
  context.location = { pathname: "/pony-factor/fractured-GH/pull/42" };
  context.document.querySelectorAll = () => [{ textContent: "🐛 Fix layout", closest() { return null; } }];
  const scope = {
    querySelector(selector) { return selector === "#merge_title_field" ? title : body; },
    querySelectorAll(selector) { return selector.includes("button") ? [{ textContent: "Confirm squash and merge" }] : [title, body]; },
  };
  const status = {};
  const check = { hidden: true };
  context.helpers.applyAutomatically(scope, { title, body }, status, check);
  assert.equal(check.hidden, true);
  assert.equal(title.value, "Old title");
  context.queueMicrotask = () => {};
  context.helpers.configure({ ludicrousMode: true });
  context.helpers.applyAutomatically(scope, { title, body }, status, check);
  assert.equal(title.value, "🐛 Fix layout (#42)");
  assert.equal(body.value, "- 🐛 Fix layout");
  assert.equal(check.hidden, false);
  body.value = "My reviewed description";
  context.helpers.applyAutomatically(scope, { title, body }, status, check);
  assert.equal(body.value, "My reviewed description");
  assert.equal(check.hidden, false);
});

function confirmationFixture() {
  const { configure, captureSquashClick, confirmAutomatically, applyAutomatically } = context.helpers;
  context.document.querySelectorAll = () => [];
  context.queueMicrotask = () => {};
  configure({ ludicrousMode: false });
  configure({ ludicrousMode: true });
  let now = 1000;
  context.Date = { now: () => now };
  context.location = { pathname: "/pony-factor/fractured-GH/pull/42" };
  context.getComputedStyle = () => ({ visibility: "visible" });
  const element = properties => ({
    isConnected: true, getClientRects() { return [1]; }, closest() { return null; },
    matches() { return false; }, dispatchEvent() {}, ...properties,
  });
  const initial = element({ textContent: "Squash and merge", closest(selector) {
    return selector === 'button, input[type="submit"]' ? this : null;
  } });
  let clicks = 0;
  const confirm = element({ textContent: "Confirm squash and merge", click() { clicks++; } });
  const title = element({ value: "Old title" });
  const body = element({ value: "* 🐛 Fix layout" });
  const fields = { title, body };
  const existing = [initial];
  context.document.querySelectorAll = selector => selector === 'button, input[type="submit"]'
    ? existing : selector.startsWith("[data-fractured-") ? []
      : [{ textContent: "🐛 Fix layout", closest() { return null; } }];
  const scope = {
    querySelector(selector) { return selector === "#merge_title_field" ? title : body; },
    querySelectorAll(selector) { return selector.includes("button") ? [confirm] : [title, body]; },
  };
  return {
    initial, confirm, fields, existing, configure,
    authorize(overrides = {}) {
      captureSquashClick({ isTrusted: true, defaultPrevented: false, target: initial, ...overrides });
    },
    format() { applyAutomatically(scope, fields, {}, { hidden: true }); },
    submit() { confirmAutomatically(confirm, fields); },
    clicks: () => clicks,
    expire() { now += 5000; },
  };
}

test("Ludicrous confirmation requires a trusted initial click and formatting, and is consumed once", () => {
  const fixture = confirmationFixture();
  fixture.submit();
  fixture.authorize();
  fixture.submit();
  assert.equal(fixture.clicks(), 0);
  fixture.format();
  assert.equal(fixture.fields.title.value, "🐛 Fix layout (#42)");
  assert.equal(fixture.fields.body.value, "- 🐛 Fix layout");
  fixture.submit();
  fixture.submit();
  assert.equal(fixture.clicks(), 1);
});

for (const [name, prepare, authorize, after] of [
  ["without an initial click", () => {}, false],
  ["after an untrusted click", () => {}, { isTrusted: false }],
  ["after a prevented click", () => {}, { defaultPrevented: true }],
  ["when Ludicrous Mode is off", f => f.configure({ ludicrousMode: false }), true],
  ["for an already visible confirmation", f => f.existing.push(f.confirm), true],
  ["for a merge-method menu selection", f => {
    f.initial.closest = selector => selector.includes('[role="menu"]') ? {} : f.initial;
  }, true],
  ["for a disabled confirmation", f => { f.confirm.matches = () => true; }, true],
  ["for a hidden confirmation", f => { f.confirm.getClientRects = () => []; }, true],
  ["for hidden merge fields", f => { f.fields.body.getClientRects = () => []; }, true],
  ["for a ruleset-bypass confirmation", f => {
    f.confirm.textContent = "Confirm bypass rules and merge (squash)";
  }, true],
  ["after navigating to another PR", () => {}, true, () => {
    context.location.pathname = "/pony-factor/fractured-GH/pull/43";
  }],
  ["after the intent expires", () => {}, true, f => f.expire()],
  ["after disabling Ludicrous Mode", () => {}, true, f => f.configure({ ludicrousMode: false })],
  ["after another trusted click", () => {}, true, f => f.authorize({ target: { closest: () => null } })],
]) {
  test("does not submit a squash merge " + name, () => {
    const fixture = confirmationFixture();
    prepare(fixture);
    if (authorize) fixture.authorize(authorize === true ? {} : authorize);
    fixture.format();
    if (after) {
      // Disabling the formatter may inspect its injected controls.
      if (name === "after disabling Ludicrous Mode") context.document.querySelectorAll = () => [];
      after(fixture);
    }
    fixture.submit();
    assert.equal(fixture.clicks(), 0);
  });
}
