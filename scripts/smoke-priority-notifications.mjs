import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, expect } from "playwright/test";

const extensionPath = process.env.EXTENSION_PATH
  ? resolve(process.env.EXTENSION_PATH) : resolve(import.meta.dirname, "..");
const profilePath = mkdtempSync(join(tmpdir(), "fractured-priority-ci-"));
let context;

try {
  context = await chromium.launchPersistentContext(profilePath, {
    channel: "chromium",
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`,
      "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  const worker = context.serviceWorkers()[0] ||
    await context.waitForEvent("serviceworker", { timeout: 20000 });
  const extensionId = new URL(worker.url()).hostname;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.getByRole("tab", { name: "People" }).click();
  await options.getByRole("button", { name: "Manage priority accounts in Inbox" }).click();
  await expect(options.getByRole("tab", { name: "Inbox" })).toHaveAttribute("aria-selected", "true");
  await expect(options.locator("#priority-inbox-accounts")).toBeFocused();
  await expect(options.locator("#settings-panel-general")).toBeHidden();
  await expect(options.locator("#hide-inbox-while-busy")).toBeChecked();
  const pulls = options.getByLabel("Priority pull requests (one per line)");
  const accounts = options.getByLabel("Priority GitHub users (one per line)");
  await pulls.fill("https://github.com/acme/project/pull/12/files");
  await pulls.blur();
  await expect.poll(async () => (await worker.evaluate(() => chrome.storage.local.get("priorityPullRequests"))).priorityPullRequests)
    .toEqual(["acme/project/pull/12"]);
  await accounts.fill("@alice");
  await accounts.blur();
  await expect.poll(async () => (await worker.evaluate(() => chrome.storage.local.get("priorityInboxAccounts"))).priorityInboxAccounts)
    .toEqual(["alice"]);
  await options.reload();
  await expect(pulls).toHaveValue("acme/project#12");
  await expect(accounts).toHaveValue("alice");
  await worker.evaluate(() => chrome.storage.local.set({
    organizationNotificationInboxesEnabled: true,
    excludeOrganizationNotificationsFromMainInbox: true,
    notificationOrganizations: ["acme"],
    mutedInboxAccounts: ["alice", "bot"],
    inboxesVisibleUntil: 0,
    deleteMergedInboxBranches: false,
  }));
  await options.close();

  let timestamp = "2026-12-25T12:00:00Z";
  const postBodies = [];
  let inboxReads = 0;
  const row = (id, kind, number, actor, title) => `
    <li class="notifications-list-item" data-notification-id="${id}">
      <span class="notifications-list-item-repository">acme/project</span>
      <a href="/acme/project/${kind}/${number}?notification_referrer_id=NT_${id}">${title}</a>
      <div class="AvatarStack"><div class="AvatarStack-body"><a href="/${actor}">${actor}</a></div></div>
      <relative-time datetime="${timestamp}"></relative-time>
      <form action="/notifications/beta/archive" method="post"><input name="authenticity_token" value="fixture">
        <input name="notification_ids[]" value="${id}"><button type="submit">Done</button>
      </form>
    </li>`;
  const inbox = () => `<!doctype html><html><head><meta name="user-login" content="fixtureviewer"></head>
    <body><main><div class="js-notifications-list"><div class="Box-body"><ul>
      ${row("12", "pull", "12", "bot", "Priority PR")}
      ${row("13", "issues", "13", "alice", "Priority user")}
      ${row("14", "pull", "14", "bot", "Ordinary muted PR")}
    </ul></div></div></main></body></html>`;

  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://github.com") return route.abort();
    if (url.pathname === "/notifications/beta/archive") {
      postBodies.push(route.request().postData());
      return route.fulfill({ status: 200, contentType: "text/html", body: "" });
    }
    if (url.pathname === "/notifications") {
      if (route.request().method() === "GET") inboxReads++;
      return route.fulfill({ contentType: "text/html", body: inbox() });
    }
    if (url.pathname === "/users/status") return route.fulfill({ contentType: "text/html", body: '<input name="limited_availability" type="checkbox" checked>' });
    return route.fulfill({ contentType: "text/html", body: '<!doctype html><html><head><meta name="user-login" content="fixtureviewer"></head><body><main>Fixture</main></body></html>' });
  });

  const page = await context.newPage();
  await page.bringToFront();
  await page.goto("https://github.com/fractured-ci-priority");
  const panel = page.locator("#fractured-priority-notifications");
  await expect(panel.getByRole("link", { name: "Priority PR" })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Priority user" })).toBeVisible();
  await expect(panel.getByRole("link")).toHaveCount(2);
  await expect(panel.getByRole("link", { name: "Priority PR" })).toHaveAttribute("href", "https://github.com/acme/project/pull/12");
  await expect.poll(() => postBodies.some(body => body.includes("notification_ids%5B%5D=14"))).toBe(true);
  assert.ok(postBodies.every(body => !/notification_ids%5B%5D=1[23]/.test(body)), "priority notifications cannot be auto-archived");
  await panel.getByRole("button", { name: "Dismiss" }).click();
  await expect(panel).toHaveCount(0);
  const previousReads = inboxReads;
  await page.reload();
  await expect.poll(() => inboxReads).toBeGreaterThan(previousReads + 1);
  await page.waitForTimeout(600);
  await expect(panel).toHaveCount(0);

  const next = await context.newPage();
  await next.bringToFront();
  await next.goto("https://github.com/notifications");
  await expect(next.locator('[data-notification-id="12"]')).toBeVisible();
  await expect(next.locator('[data-notification-id="13"]')).toBeVisible();
  await expect(next.locator('[data-notification-id="14"]')).toHaveCount(0);
  await expect(next.locator("#fractured-priority-notifications")).toHaveCount(0);

  timestamp = "2026-12-25T12:01:00Z";
  await next.reload();
  await expect(next.locator("#fractured-priority-notifications").getByRole("link")).toHaveCount(2);
  await next.close();
  await page.close();
  console.log("Chromium verified priority settings, filter exceptions, local popup, cross-tab deduplication, and new updates.");
} finally {
  await context?.close();
  rmSync(profilePath, { recursive: true, force: true });
}
