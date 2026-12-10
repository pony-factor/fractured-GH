const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
