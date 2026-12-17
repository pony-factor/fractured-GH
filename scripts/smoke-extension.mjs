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

  await options.close();
  const openedOptions = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Full settings" }).click();
  await expect(await openedOptions).toHaveURL(`chrome-extension://${extensionId}/options.html`);
  assert.deepEqual(pageErrors, [], "Extension pages and content scripts must not throw");
  console.log("Chromium verified default inbox hiding, the eight-hour window and expiry, Busy status, and settings persistence.");
} finally {
  await context?.close();
  rmSync(profilePath, { recursive: true, force: true });
}
