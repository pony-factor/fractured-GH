import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, expect } from "playwright/test";

const extensionPath = process.env.EXTENSION_PATH
  ? resolve(process.env.EXTENSION_PATH)
  : resolve(import.meta.dirname, "..");
const profilePath = mkdtempSync(join(tmpdir(), "fractured-ci-chromium-"));
let context;

try {
  context = await chromium.launchPersistentContext(profilePath, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      "--no-proxy-server",
      "--host-resolver-rules=MAP chatgpt.com ~NOTFOUND",
    ],
  });

  const worker = context.serviceWorkers()[0] ||
    await context.waitForEvent("serviceworker", { timeout: 20000 });
  const extensionId = new URL(worker.url()).hostname;
  assert.match(extensionId, /^[a-p]{32}$/);

  const options = await context.newPage();
  const pageErrors = [];
  context.on("page", (page) => page.on("pageerror", (error) => pageErrors.push(error.stack)));
  options.on("pageerror", (error) => pageErrors.push(error.stack));
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByRole("heading", { name: "Fractured GitHub" }).waitFor();
  await options.getByRole("tab", { name: "Repositories" }).click();
  assert.equal(await options.locator("#settings-panel-repositories").isVisible(), true);
  assert.equal(await options.locator("#settings-panel-general").isVisible(), false);

  const github = await context.newPage();
  let busy = false;
  await github.route("https://github.com/users/status?*", (route) => route.fulfill({
    contentType: "text/html",
    body: `<input type="checkbox" name="limited_availability"${busy ? " checked" : ""}>`,
  }));
  await github.route("https://github.com/notifications?*", (route) => route.fulfill({
    contentType: "text/html",
    body: '<div class="notifications-list-item"></div>',
  }));
  await worker.evaluate(() => chrome.storage.local.set({
    organizationNotificationInboxesEnabled: true,
    notificationOrganizations: ["acme", "example"],
  }));
  await github.route("https://github.com/fractured-ci-smoke", (route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: `<!doctype html><html><head><title>CI fixture</title></head><body>
      <header class="AppHeader" role="banner">
        <a id="AppHeader-notifications-button" href="/notifications">Inbox</a>
      </header>
      <main>GitHub fixture <a href="/copilot">Copilot</a></main>
    </body></html>`,
  }));
  await github.goto("https://github.com/fractured-ci-smoke");
  await github.waitForSelector("#fractured-github-hide-copilot-style", {
    state: "attached",
    timeout: 15000,
  });
  const copilot = github.getByRole("link", { name: "Copilot", includeHidden: true });
  await expect(copilot).toBeHidden();

  const inboxes = [
    github.locator("#AppHeader-notifications-button"),
    github.locator('[data-fractured-github-organization-notification="acme"]'),
    github.locator('[data-fractured-github-organization-notification="example"]'),
  ];
  for (const inbox of inboxes) await expect(inbox).toHaveCSS("display", "none");
  await expect.poll(() => github.evaluate(() => localStorage.getItem("fractured-github-busy"))).toBe("false");

  const popupPath = await worker.evaluate(() => chrome.action.getPopup({}));
  assert.equal(popupPath, `chrome-extension://${extensionId}/popup.html`);
  const popup = await context.newPage();
  await popup.goto(popupPath);
  const showInboxes = popup.getByRole("checkbox", { name: "Show inboxes", exact: true });
  await expect(popup.getByRole("checkbox")).toHaveCount(1);
  await expect(showInboxes).not.toBeChecked();
  const startedAt = Date.now();
  await showInboxes.check();
  for (const inbox of inboxes) await expect(inbox).toBeVisible();
  const { inboxesVisibleUntil } = await worker.evaluate(() => chrome.storage.local.get("inboxesVisibleUntil"));
  const eightHours = 8 * 60 * 60 * 1000;
  assert.ok(inboxesVisibleUntil >= startedAt + eightHours && inboxesVisibleUntil <= Date.now() + eightHours);

  busy = true;
  await github.evaluate(() => window.dispatchEvent(new Event("focus")));
  for (const inbox of inboxes) await expect(inbox).toHaveCSS("display", "none");
  busy = false;
  await github.evaluate(() => window.dispatchEvent(new Event("focus")));
  for (const inbox of inboxes) await expect(inbox).toBeVisible();

  await worker.evaluate(() => chrome.storage.local.set({ hideInboxWhileBusy: false }));
  await github.reload();
  for (const inbox of inboxes) await expect(inbox).toBeVisible();

  await popup.reload();
  await expect(showInboxes).toBeChecked();
  await showInboxes.uncheck();
  for (const inbox of inboxes) await expect(inbox).toHaveCSS("display", "none");
  await showInboxes.check();
  for (const inbox of inboxes) await expect(inbox).toBeVisible();
  await worker.evaluate(() => chrome.storage.local.set({ inboxesVisibleUntil: Date.now() + 1000 }));
  for (const inbox of inboxes) await expect(inbox).toHaveCSS("display", "none");
  await expect(showInboxes).not.toBeChecked();
  await github.reload();
  for (const inbox of inboxes) await expect(inbox).toHaveCSS("display", "none");

  // Exercise the settings UI and real chrome.storage change propagation.
  await options.getByRole("tab", { name: "Copilot", exact: true }).click();
  const hideCopilot = options.locator("#hide-copilot");
  await expect(hideCopilot).toBeChecked();
  await hideCopilot.uncheck();
  await expect(copilot).toBeVisible();
  await options.reload();
  await expect(hideCopilot).not.toBeChecked();
  await github.reload();
  await expect(copilot).toBeVisible();
  await hideCopilot.check();
  await expect(copilot).toBeHidden();
  await options.reload();
  await expect(hideCopilot).toBeChecked();
  // The method chooser must update the real primary button, never activate it.
  await options.locator("#settings-tab-pull-requests").click();
  const method = options.locator("#default-merge-method");
  await expect(method).toHaveValue("github");
  await method.selectOption("squash");
  await expect.poll(async () => (await worker.evaluate(() =>
    chrome.storage.local.get("defaultMergeMethod"))).defaultMergeMethod).toBe("squash");
  const pr = await context.newPage();
  await pr.route("https://github.com/fractured-ci/example/pull/1", route => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html><body><nav><button aria-label="Code" aria-haspopup="menu">Repo Code</button></nav>
      <main><div data-testid="pull-request-header">
        <div><h1>Fixture PR</h1><button id="title-edit">Edit title</button></div>
        <div id="fixture-pr-actions">
          <span id="code-wrapper"><button aria-label="Code" aria-haspopup="menu"><svg class="octicon-code"></svg></button></span>
          <span id="bell-wrapper"><button aria-label="Subscribe"><svg class="octicon-bell"></svg></button></span>
        </div>
      </div>
      <div id="preview-layout">
        <div data-component="PageLayout.Content">
          <section data-telemetry-action="pull_requests.conversation.region">
            <div class="CondensedForYouContainer__fixture" aria-label="Recommended action">
              <h3>Able to merge</h3><p>Some non-required checks are failing</p>
            </div>
          </section>
        </div>
        <aside data-component="PageLayout.Pane">
          <section aria-label="Status and details"><h2>Status and details</h2></section>
        </aside>
      </div>
      <p id="unrelated-merge-copy">Able to merge</p>
      <div id="commit-row"><button aria-label="Code" aria-haspopup="menu"><svg class="octicon-code"></svg></button></div>
      <div role="group">
      <button id="merge-action" type="button">Merge pull request</button>
      <button id="method-trigger" aria-label="Select merge method" aria-controls="method-menu" aria-expanded="false" type="button">▼</button>
      <div id="method-menu" role="menu" hidden>
        <button role="menuitemradio" aria-checked="true" type="button">Create a merge commit</button>
        <button role="menuitemradio" aria-checked="false" type="button">Squash and merge</button>
        <button role="menuitemradio" aria-checked="false" type="button" disabled>Rebase and merge</button>
      </div></div>
      <div role="dialog" hidden><button id="squash-confirm">Squash and merge</button></div>
      <script>
      const trigger = document.getElementById("method-trigger");
      const menu = document.getElementById("method-menu");
      const primary = document.getElementById("merge-action");
      primary.addEventListener("click", () => primary.dataset.published = "true");
      trigger.addEventListener("click", () => {
        menu.hidden = !menu.hidden;
        if (!menu.hidden) trigger.dataset.openCount = String(Number(trigger.dataset.openCount || 0) + 1);
        trigger.setAttribute("aria-expanded", String(!menu.hidden));
      });
      for (const option of menu.querySelectorAll("button")) {
        option.addEventListener("click", () => {
          for (const item of menu.querySelectorAll("button")) item.setAttribute("aria-checked", String(item === option));
          primary.textContent = option.textContent === "Create a merge commit" ? "Merge pull request" : option.textContent;
          menu.hidden = true;
          trigger.setAttribute("aria-expanded", "false");
        });
      }
      </script></main></body></html>`,
  }));
  await pr.goto("https://github.com/fractured-ci/example/pull/1");
  const fixCi = pr.locator("a#fractured-fix-ci");
  const topOrder = pr.locator("#fixture-pr-actions > a#fractured-fix-ci:has(+ #code-wrapper + #bell-wrapper)");
  const sidebar = pr.locator("#fractured-pr-sidebar-toggle-holder");
  await expect(topOrder).toHaveCount(1);
  const sidebarToggle = sidebar.getByRole("button", { name: "Hide pull request sidebar" });
  const pane = pr.locator('[data-component="PageLayout.Pane"]');
  await expect(sidebarToggle).toBeVisible();
  await sidebarToggle.click();
  await expect(pane).toBeHidden();
  await sidebar.getByRole("button", { name: "Show pull request sidebar" }).click();
  await expect(pane).toBeVisible();
  // Client-side GitHub navigation need not emit Turbo, PJAX or popstate.
  await pr.evaluate(() => {
    history.pushState(null, "", "/fractured-ci/example/issues/2");
    document.body.append(document.createElement("div"));
  });
  await expect(sidebar).toHaveCount(0);
  await pr.evaluate(() => {
    history.pushState(null, "", "/fractured-ci/example/pull/1");
    const layout = document.getElementById("preview-layout");
    const shell = document.createElement("div");
    shell.setAttribute("data-component", "PageLayout.Content");
    layout.replaceWith(shell);
    shell.append(layout);
  });
  await expect(sidebarToggle).toBeVisible();
  await expect(sidebar).toHaveCount(1);
  await sidebarToggle.click();
  await expect(pane).toBeHidden();
  await sidebar.getByRole("button", { name: "Show pull request sidebar" }).click();
  await expect(pane).toBeVisible();
  const mergeBanner = pr.locator('[aria-label="Recommended action"]');
  await expect(mergeBanner.getByRole("heading")).toHaveText("Ready to flip");
  await expect(mergeBanner.getByText("Some non-required checks are failing")).toBeVisible();
  await expect(pr.locator("#unrelated-merge-copy")).toHaveText("Able to merge");
  await worker.evaluate(() => chrome.storage.local.set({ readyToMergeLabel: "" }));
  await expect(mergeBanner.getByRole("heading")).toHaveText("Able to merge");
  await worker.evaluate(() => chrome.storage.local.set({ readyToMergeLabel: "Ready to flip" }));
  await expect(mergeBanner.getByRole("heading")).toHaveText("Ready to flip");
  await pr.evaluate(() => {
    const rail = document.getElementById("fractured-pr-sidebar-toggle-holder");
    const shortcut = document.querySelector("a#fractured-fix-ci");
    rail.prepend(shortcut.cloneNode(true));
    const unrelated = document.createElement("button");
    unrelated.id = "unrelated-crystal-ball";
    unrelated.textContent = "🔮";
    rail.append(unrelated);
    const toolbar = document.getElementById("fixture-pr-actions");
    toolbar.replaceWith(toolbar.cloneNode(true));
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(fixCi).toHaveCount(1);
  await expect(topOrder).toHaveCount(1);
  await expect(sidebar.locator("a#fractured-fix-ci")).toHaveCount(0);
  await expect(pr.locator("#unrelated-crystal-ball")).toHaveCount(1);
  await expect(pr.locator("h1 + #title-edit")).toHaveCount(1);
  await worker.evaluate(() => chrome.storage.local.set({ fixCiEnabled: false }));
  await expect(fixCi).toHaveCount(0);
  await expect(sidebarToggle).toBeVisible();
  await expect(pr.locator("#bell-wrapper button")).toHaveCount(1);
  await worker.evaluate(() => chrome.storage.local.set({ fixCiEnabled: true }));
  await expect(topOrder).toHaveCount(1);
  await pr.evaluate(() => {
    history.pushState(null, "", "/fractured-ci/example/issues/2");
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(fixCi).toHaveCount(0);
  await pr.evaluate(() => {
    history.pushState(null, "", "/fractured-ci/example/pull/2/commits");
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(topOrder).toHaveAttribute("href", /pull%2F2$/);
  await pr.evaluate(() => {
    const toolbar = document.getElementById("fixture-pr-actions");
    window.fixtureToolbar = toolbar;
    toolbar.remove();
  });
  await expect(fixCi).toHaveCount(0);
  await pr.evaluate(() => {
    document.querySelector('[data-testid="pull-request-header"]').append(window.fixtureToolbar);
    history.replaceState(null, "", "/fractured-ci/example/pull/1");
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(topOrder).toHaveCount(1);
  const primary = pr.locator("#merge-action");
  const ludicrousIcon = "data-fractured-ludicrous-squash";
  const ludicrousMode = options.locator("#ludicrous-mode");
  await expect(primary).toHaveText("Squash and merge");
  await expect(primary).not.toHaveAttribute(ludicrousIcon);
  await ludicrousMode.check();
  await expect(primary).toHaveAttribute(ludicrousIcon, "");
  assert.ok((await primary.evaluate(button => getComputedStyle(button, "::before").content)).includes("⚡"));
  await expect(primary).toHaveAccessibleName("Squash and merge");
  await expect(pr.locator("#squash-confirm")).not.toHaveAttribute(ludicrousIcon);
  await ludicrousMode.uncheck();
  await expect(primary).not.toHaveAttribute(ludicrousIcon);
  await ludicrousMode.check();
  await expect(primary).toHaveAttribute(ludicrousIcon, "");
  await expect(primary).not.toHaveAttribute("data-published", "true");
  // Manual override survives DOM mutations on this page.
  await pr.locator("#method-trigger").click();
  await expect(pr.getByRole("menuitemradio", { name: "Squash and merge" })).not.toHaveAttribute(ludicrousIcon);
  await pr.getByRole("menuitemradio", { name: "Create a merge commit" }).click();
  await expect(primary).toHaveText("Merge pull request");
  await expect(primary).not.toHaveAttribute(ludicrousIcon);
  await method.selectOption("rebase");
  // Ensure the unavailable-method attempt actually ran before checking that its menu closes.
  await expect(pr.locator("#method-trigger")).toHaveAttribute("data-open-count", "3");
  await expect(pr.locator("#method-menu")).toBeHidden({ timeout: 5000 });
  await expect(primary).toHaveText("Merge pull request");
  await expect(primary).not.toHaveAttribute("data-published", "true");
  await options.reload();
  await expect(method).toHaveValue("rebase");
  await pr.close();

  // GitHub documents file drops on the Markdown field. Exercise that event
  // across the extension/page boundary without sending files to a service.
  const draft = await context.newPage();
  const compareUrl = "https://github.com/fractured-ci/example/compare/main...example?expand=1";
  const attachmentUrl = "https://github.com/user-attachments/assets/fixture-first";
  const secondUrl = "https://github.com/user-attachments/assets/fixture-second";
  await context.route("https://chatgpt.com/**", route => route.fulfill({
    contentType: "text/html",
    body: "<!doctype html><title>Offline spellcheck fixture</title>",
  }));
  await draft.route(compareUrl, route => route.fulfill({
    contentType: "text/html",
    body: String.raw`<!doctype html><html><body><main style="width:400px"><h1>Open a pull request</h1>
      <form id="compare">
        <input name="pull_request[title]" value="Show the screenshots">
        <div role="tablist" aria-label="Add a comment">
          <button type="button" role="tab" aria-selected="true">Write</button>
          <button type="button" role="tab" aria-selected="false">Preview</button>
        </div>
        <div role="tabpanel" aria-label="Write">
          <textarea name="pull_request[body]" aria-label="Comment">Before:&#10;&#10;After:&#10;</textarea>
          <button type="button">Paste, drop, or click to add files</button>
        </div>
        <input id="unrelated-picker" type="file" accept="image/*" hidden>
        <div><button type="submit">Create pull request</button></div>
      </form>
      <script>
        const field = document.querySelector("textarea");
        const form = document.getElementById("compare");
        form.addEventListener("submit", event => {
          event.preventDefault();
          form.dataset.submitted = "true";
        });
        document.getElementById("unrelated-picker").addEventListener("change", () => {
          form.dataset.wrongPicker = "true";
        });
        const urls = [${JSON.stringify(attachmentUrl)}, ${JSON.stringify(secondUrl)}];
        field.addEventListener("drop", async event => {
          if (!(event instanceof DragEvent)) return;
          const [file] = event.dataTransfer.files;
          if (file?.type !== "image/png" || !file.name.endsWith("-rounded.png")) return;
          event.preventDefault();
          const index = Number(form.dataset.uploads || 0);
          form.dataset.uploads = index + 1;
          const bitmap = await createImageBitmap(file);
          if (bitmap.width !== 400 || bitmap.height !== 200) throw Error("PNG dimensions changed");
          bitmap.close();
          field.value += '\n\n<img width="400" height="200" alt="' + file.name.replace(/\.png$/, '') + '" src="' + urls[index] + '">\n';
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
      </script>
    </main></body></html>`,
  }));
  await draft.goto(compareUrl);
  const body = draft.getByRole("textbox", { name: "Comment" });
  const testPng = Buffer.from(await draft.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 200;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#2752a3";
    ctx.fillRect(0, 0, 400, 200);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  const crop = draft.getByRole("button", { name: "Add rounded image (upload after spellcheck)" });
  for (const [name, position] of [["before", 9], ["after", null]]) {
    await body.evaluate((field, offset) => {
      field.focus();
      const target = offset ?? field.value.length;
      field.setSelectionRange(target, target);
    }, position);
    await crop.click();
    await draft.locator(".fractured-rounded-image-picker").setInputFiles({
      name: name + ".png", mimeType: "image/png", buffer: testPng,
    });
    await expect(draft.getByRole("dialog", { name: "Add image" })).toHaveCount(0);
  }
  await expect(body).toHaveValue(/!\[before\]\(fractured-pending-image:[^)]+\).*?!\[after\]\(fractured-pending-image:[^)]+\)/s);
  await expect(draft.locator("#compare")).not.toHaveAttribute("data-uploads", /./);
  const openedSpellcheck = context.waitForEvent("page");
  await draft.getByRole("button", { name: "Spellcheck title and body; generate a title if blank" }).click();
  await (await openedSpellcheck).close();
  await worker.evaluate(async () => {
    const key = "fracturedSpellcheckJobV1";
    const job = (await chrome.storage.local.get(key))[key];
    await chrome.storage.local.set({ [key]: { ...job, status: "complete", result: job.original } });
  });
  await expect(body).toHaveValue(`Before:\n\n![before](${attachmentUrl})After:\n![after](${secondUrl})`);
  await expect(draft.locator("#compare")).toHaveAttribute("data-uploads", "2");
  await expect(draft.locator("#compare")).not.toHaveAttribute("data-wrong-picker", "true");
  await expect(draft.locator("#compare")).not.toHaveAttribute("data-submitted", "true");
  await draft.close();

  // An in-flow panel must push the editor down and leave it editable while
  // spellcheck is pending, including in a narrow PR review column.
  for (const [path, titleName, bodyName, submitLabel, width] of [
    ["issues/new", "issue[title]", "issue[body]", "Create issue", 750],
    ["compare/main...inline", "pull_request[title]", "pull_request[body]", "Create pull request", 560],
    ["pull/42/changes", null, "comment[body]", "Add single comment", 375],
  ]) {
    const compose = await context.newPage();
    await compose.setViewportSize({ width, height: 800 });
    const url = "https://github.com/fractured-ci/example/" + path;
    await compose.route(url, route => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><form>
        ${titleName ? `<input name="${titleName}" value="Draft title">` : ""}
        <div><textarea name="${bodyName}" aria-label="Draft text" style="display:block; width:100%; box-sizing:border-box">Original draft</textarea></div>
        <button type="submit">${submitLabel}</button>
      </form>`,
    }));
    await compose.goto(url);
    const editor = compose.getByRole("textbox", { name: "Draft text" });
    const before = await editor.boundingBox();
    const opened = context.waitForEvent("page");
    await compose.locator(".fractured-spellcheck-enhancer").click();
    await (await opened).close();
    const panel = compose.locator("#fractured-spellcheck-sidebar");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("position", "static");
    assert.equal(await editor.evaluate(element => element.previousElementSibling?.id), "fractured-spellcheck-sidebar");
    const [panelBox, editorBox] = await Promise.all([panel.boundingBox(), editor.boundingBox()]);
    assert.ok(editorBox.y > before.y && panelBox.y + panelBox.height <= editorBox.y);
    await editor.click();
    await editor.press("End");
    await editor.press("x");
    await expect(editor).toHaveValue("Original draftx");
    await panel.getByRole("button", { name: "Close spellcheck changes" }).click();
    await expect(panel).toHaveCount(0);
    await expect(editor).toHaveValue("Original draftx");
    await compose.close();
  }

  // The GitHub apply step must accept corrected labels, not just corrected
  // surrounding prose. Supply a deterministic model result; no post is sent.
  const linkDraft = await context.newPage();
  const linkDraftUrl = "https://github.com/fractured-ci/example/issues/new";
  const linkText = "[teh guide](https://example.com/teh?q=1#anchor) [teh reference][ref]\n[ref]: https://example.com/reference";
  await linkDraft.route(linkDraftUrl, route => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><form><input name="issue[title]" value="Draft title">
      <textarea name="issue[body]" aria-label="Draft text">${linkText}</textarea>
      <button type="submit">Create issue</button></form>`,
  }));
  await linkDraft.goto(linkDraftUrl);
  const linkEditor = linkDraft.getByRole("textbox", { name: "Draft text" });
  const linkOpened = context.waitForEvent("page");
  await linkDraft.locator(".fractured-spellcheck-enhancer").click();
  await (await linkOpened).close();
  await worker.evaluate(async () => {
    const key = "fracturedSpellcheckJobV1";
    const job = (await chrome.storage.local.get(key))[key];
    const result = { title: job.original.title, body: job.original.body.replace("[teh guide]", "[the guide]")
      .replace("[teh reference]", "[the reference]") };
    await chrome.storage.local.set({ [key]: { ...job, status: "complete", result } });
  });
  await expect(linkEditor).toHaveValue(linkText.replace("[teh guide]", "[the guide]")
    .replace("[teh reference]", "[the reference]"));
  await linkDraft.close();

  // Decode the actual staged PNG in Chromium instead of mocking canvas output.
  const imageDraft = await context.newPage();
  await imageDraft.setContent('<textarea>Before screenshots:</textarea>');
  await imageDraft.addScriptTag({
    path: join(extensionPath, "features", "writing", "spellcheck", "image-attachments.js"),
  });
  const image = await imageDraft.evaluate(async () => {
    const width = 1855;
    const height = 785;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const drawing = canvas.getContext("2d");
    drawing.fillStyle = "#edf2f8";
    drawing.fillRect(0, 0, width, height);
    const original = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));

    const editor = document.querySelector("textarea");
    editor.setSelectionRange(editor.value.length, editor.value.length);
    const token = await globalThis.fracturedSpellcheckImages.add(
      editor, new File([original], "Screenshot.png", { type: "image/png" }),
    );
    const [{ item: { file } }] = globalThis.fracturedSpellcheckImages.snapshotPending(editor);
    const bitmap = await createImageBitmap(file);
    try {
      function sample(w, h) {
        canvas.width = w;
        canvas.height = h;
        drawing.drawImage(bitmap, 0, 0, w, h);
        return [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [w >> 1, 0], [w >> 1, h >> 1]]
          .map(([x, y]) => drawing.getImageData(x, y, 1, 1).data[3]);
      }
      return {
        draft: editor.value,
        token,
        mime: file.type,
        width: bitmap.width,
        height: bitmap.height,
        naturalAlpha: sample(bitmap.width, bitmap.height),
        renderedAlpha: sample(800, 339),
      };
    } finally {
      bitmap.close();
    }
  });
  assert.match(image.token, /^!\[Screenshot\]\(fractured-pending-image:[\w-]+\)$/);
  assert.equal(image.draft, "Before screenshots:" + image.token);
  assert.equal(image.mime, "image/png");
  assert.equal(image.width, 1855);
  assert.equal(image.height, 785);
  assert.deepEqual(image.naturalAlpha, [0, 0, 0, 0, 255, 255]);
  assert.deepEqual(image.renderedAlpha, image.naturalAlpha);
  await imageDraft.close();

  // GitHub's new PR overview keeps the closure event in its Activity panel.
  // Reproduce the public #2232 event with a synthetic embedded-layout payload.
  const closedPr = await context.newPage();
  const closedRoute = "https://github.com/fractured-ci/example/pull/2232";
  const closedTime = "2026-02-06T20:16:11Z";
  const closedLayout = {
    repository: { ownerLogin: "fractured-ci", name: "example" },
    pullRequest: { number: 2232, state: "CLOSED", mergeCommitSha: null, closedTime },
  };
  const closureEvent = { additionalInfo: { issueEvent: { eventType: "closed" } }, timestamp: closedTime };
  let closureRequests = 0;
  await closedPr.route(closedRoute + "/page_data/catch_up?*", route => {
    closureRequests++;
    return route.fulfill({ json: {
      summary: { closed: { count: 1, events: [{ ...closureEvent, user: { login: "VerifiedCloser" } }] } },
      timeline: [{ ...closureEvent, id: "IssueEvent_22598874501", user: { displayLogin: "VerifiedCloser" } }],
    } });
  });
  await closedPr.route(closedRoute, route => route.fulfill({ contentType: "text/html", body:
    `<!doctype html><html><head><title>Closed PR fixture</title></head><body>
    <script type="application/json" data-target="react-app.embeddedData">${JSON.stringify({ payload: { pullRequestsLayoutRoute: closedLayout } })}</script>
    <main><h1>Closed fixture</h1><div data-component="PageHeader.Description"><div class="PullRequestHeaderSummary-module__summaryContainer--fixture"><span id="native-close">closed 10 months ago</span></div></div></main>
    </body></html>`,
  }));
  await closedPr.goto(closedRoute);
  const closureDetails = closedPr.locator("[data-fractured-closure-details]");
  await expect(closureDetails).toContainText("Closed by VerifiedCloser on");
  await expect(closureDetails.getByRole("link", { name: "VerifiedCloser" })).toHaveAttribute("href", "/VerifiedCloser");
  await expect(closedPr.locator("#native-close")).toHaveText("closed 10 months ago");
  await expect(closureDetails).toHaveCount(1);
  assert.equal(closureRequests, 1);
  await closedPr.evaluate(() => {
    const summary = document.querySelector('[class*="PullRequestHeaderSummary-module__summaryContainer"]');
    const fresh = summary.cloneNode(true);
    fresh.querySelector("[data-fractured-closure-details]")?.remove();
    summary.replaceWith(fresh);
  });
  await expect(closureDetails).toContainText("Closed by VerifiedCloser on");
  await expect(closureDetails).toHaveCount(1);
  assert.equal(closureRequests, 1);
  await closedPr.evaluate(() => {
    history.pushState({}, "", "/fractured-ci/example/pull/2233");
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(closureDetails).toHaveCount(0);
  await closedPr.close();

  await options.close();
  const openedOptions = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Full settings" }).click();
  await expect(await openedOptions).toHaveURL(`chrome-extension://${extensionId}/options.html`);
  assert.deepEqual(pageErrors, [], "Extension pages and content scripts must not throw");
  console.log("Chromium verified default inbox hiding, the eight-hour window and expiry, Busy status, settings persistence, and native PR draft image drops.");
} finally {
  await context?.close();
  rmSync(profilePath, { recursive: true, force: true });
}

await import("./smoke-priority-notifications.mjs");
