const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { methodFor, isTrigger, choiceFor } = require("../../features/commits/default-merge-method.js");

test("recognizes native merge menu labels including descriptions", () => {
  assert.equal(methodFor("Create a merge commit All commits will be added"), "merge");
  assert.equal(methodFor("Squash and merge Combine commits"), "squash");
  assert.equal(methodFor("Rebase and merge"), "rebase");
  assert.equal(methodFor("Confirm squash and merge"), null);
  assert.equal(methodFor("Merge pull request"), null);
});

test("only an explicit merge method chooser outside confirmation qualifies", () => {
  const trigger = (label, dialog = false) => ({
    getAttribute: name => name === "aria-label" ? label : null,
    closest: () => dialog ? {} : null,
  });
  assert.equal(isTrigger(trigger("Select merge method")), true);
  assert.equal(isTrigger(trigger("Squash and merge")), false);
  assert.equal(isTrigger(trigger("Confirm merge")), false);
  assert.equal(isTrigger(trigger("Select merge method", true)), false);
});

test("legacy labels must own a radio; native radio menu items remain eligible", () => {
  const item = (tagName, input) => ({
    tagName, textContent: "Squash and merge",
    getAttribute: () => null, querySelector: () => input,
  });
  assert.equal(choiceFor(item("LABEL", null)), null);
  assert.equal(choiceFor(item("LABEL", {})), "squash");
  assert.equal(choiceFor(item("BUTTON", null)), "squash");
});

test("merge preference is independent of the squash formatter and persisted", () => {
  const root = path.join(__dirname, "../..");
  const read = file => fs.readFileSync(path.join(root, file), "utf8");
  assert.match(read("background.js"), /defaultMergeMethod: "github"/);
  assert.match(read("options.js"), /defaultMergeMethod: defaultMergeMethodInput.value/);
  assert.match(read("options.js"), /defaultMergeMethodInput.addEventListener\('change'/);
  assert.match(read("options.html"), /id="default-merge-method"/);
  assert.ok(JSON.parse(read("manifest.json")).content_scripts[0].js.includes("features/commits/default-merge-method.js"));
});

async function mountChooser({ disabled = false, grouped = true, selected = false, replacements = 0, replacementStartsOpen = false, delayMenu = false, open = false } = {}) {
  const element = (attributes = {}) => ({
    isConnected: true,
    getClientRects: () => [1],
    getAttribute: name => attributes[name] ?? null,
    closest: () => null,
    querySelector: () => null,
  });
  const primary = { ...element(), textContent: selected ? "Squash and merge" : "Merge pull request", disabled };
  const option = { ...element({ "aria-checked": String(selected) }), textContent: "Squash and merge" };
  const menu = { ...element(), querySelectorAll: () => [option] };
  let optionClicks = 0;
  let triggerClicks = 0;
  let trigger = {
    ...element({ "aria-labelledby": "tooltip", "aria-controls": "merge-menu" }),
    ownerDocument: { getElementById: id => id === "tooltip" ? { textContent: "Select merge method" } : null },
  };
  const group = { querySelectorAll: () => [primary, trigger] };
  let remainingReplacements = replacements;
  function setupTrigger() {
    trigger.closest = selector => grouped && selector.includes('data-component="ButtonGroup"') ? group : null;
    trigger.click = () => {
      triggerClicks++;
      if (remainingReplacements > 0) {
        remainingReplacements--;
        trigger.isConnected = false;
        open = replacementStartsOpen;
        trigger = element({ "aria-label": "Select merge method", "aria-controls": "merge-menu" });
        setupTrigger();
        return;
      }
      if (!delayMenu) open = !open;
    };
  }
  setupTrigger();
  option.click = () => { optionClicks++; open = false; };
  let rescan, trustedClick;
  const source = fs.readFileSync(path.join(__dirname, "../../features/commits/default-merge-method.js"), "utf8");
  vm.runInNewContext(source, {
    location: { pathname: "/owner/repo/pull/73" },
    document: {
      readyState: "complete",
      getElementById: () => open ? menu : null,
      querySelectorAll: selector => selector.includes("button[aria-labelledby]") ? [trigger] : [],
      addEventListener(name, callback) { if (name === "click") trustedClick = callback; },
    },
    window: { addEventListener() {} },
    MutationObserver: class { constructor(callback) { rescan = callback; } observe() {} },
    chrome: { storage: {
      onChanged: { addListener() {} },
      local: { get: async () => ({ defaultMergeMethod: "squash" }) },
    } },
    queueMicrotask, setTimeout, clearTimeout,
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  return {
    get state() { return { open, triggerClicks, optionClicks }; },
    async enableMerge() { primary.disabled = false; rescan(); await settle(); },
    async chooseManually() {
      trustedClick({ isTrusted: true, target: { closest: () => trigger } });
      open = true;
      rescan();
      await settle();
    },
  };
}

test("blocked merge action keeps the chooser closed and applies the preference once enabled", async () => {
  const page = await mountChooser({ disabled: true });
  assert.deepEqual(page.state, { open: false, triggerClicks: 0, optionClicks: 0 });
  await page.enableMerge();
  assert.deepEqual(page.state, { open: false, triggerClicks: 1, optionClicks: 1 });
});

test("an automatically opened chooser closes even if the preferred method was already selected", async () => {
  const page = await mountChooser({ grouped: false, selected: true });
  assert.deepEqual(page.state, { open: false, triggerClicks: 2, optionClicks: 0 });
});

test("an already open chooser stays under the user's control", async () => {
  const page = await mountChooser({ open: true });
  assert.deepEqual(page.state, { open: true, triggerClicks: 0, optionClicks: 0 });
});

test("the preference is applied after GitHub replaces the automatically opened chooser", async () => {
  const page = await mountChooser({ replacements: 1 });
  assert.deepEqual(page.state, { open: false, triggerClicks: 2, optionClicks: 1 });
});

test("replacement recovery is bounded to one retry", async () => {
  const page = await mountChooser({ replacements: 3 });
  assert.deepEqual(page.state, { open: false, triggerClicks: 2, optionClicks: 0 });
});

test("an open replacement chooser is left under the user's control", async () => {
  const page = await mountChooser({ replacements: 1, replacementStartsOpen: true });
  assert.deepEqual(page.state, { open: true, triggerClicks: 1, optionClicks: 0 });
});

test("trusted use of the trigger cancels a pending automatic selection", async () => {
  const page = await mountChooser({ delayMenu: true });
  assert.deepEqual(page.state, { open: false, triggerClicks: 1, optionClicks: 0 });
  await page.chooseManually();
  assert.deepEqual(page.state, { open: true, triggerClicks: 1, optionClicks: 0 });
});
