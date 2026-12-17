# Fractured GitHub

Fractured GitHub is a browser extension that customizes GitHub's interface, notifications, repositories, pull requests, and writing tools. Configure its features from the extension's settings page.

## Development

The extension uses Manifest V3. Load this repository as an unpacked extension in a Chromium-based browser, then open **Fractured GitHub** from the extensions menu. Inbox buttons start hidden. Turn on **Show inboxes** to make them visible for eight hours, or choose **Full settings** to manage other preferences.

Run the automated tests from the repository root with `node --test`. Content scripts are organized by feature under `features/`, with corresponding tests under `tests/`.

## Continuous integration

Pull requests and pushes to `main` run unit tests on Node 22 and 24, JavaScript lint and syntax checks, GitHub Actions workflow validation, and extension manifest and asset validation. The workflow builds an extension ZIP, then loads that exact artifact in Chromium to check settings navigation, saved preferences across reloads, and live updates to a GitHub page. Browser checks use a local GitHub fixture and a temporary profile; no account is required. The workflow can also be run manually from GitHub Actions.

To run the browser checks locally:

```sh
npm install --no-save --no-package-lock playwright@1.56.1
npx playwright install chromium
node scripts/smoke-extension.mjs
```

Set `EXTENSION_PATH` to an extracted extension ZIP directory to test a packaged build. Otherwise, the smoke test loads the current checkout.

### Notification rules

In **Full settings → General → Notifications → Notification rules**, paste,
edit, or copy out a version 1 JSON rule list. Save a draft, then open the
GitHub inbox. Fractured previews matches on up to 30 loaded rows before
you enable the draft for new notifications or for existing loaded rows
as well. Rules run only on loaded rows while the inbox is visible; they
never advance pagination or process saved notifications. If the native
per-thread Read or Done button cannot be identified, Fractured leaves
the thread unchanged. Hide affects the browser only.

Rules are evaluated in order; the first active matching rule wins. Set
`enabled` on each rule, `match` to `all` or `any`, and `action` to
`read`, `done`, or `hide`. Conditions specify `field`, `operator`, and
`value`, with optional `negate: true`. The fields are `repository`,
`organization` (repository owner), `reason`, `subjectType`, `title`,
and `actor`. Operators are `equals`, `contains`, and `regex` (title only,
bounded syntax; no groups, alternatives, or repetitions). Each rule can
include an `exceptions` array. Missing evidence never satisfies
a condition, and an unverified exception prevents acting. Actor matches
currently require a verifiable issue or pull-request comment author;
participant lists are not evidence. `protectPriority` defaults to true
and skips mentions, assignments, review requests, and unknown reasons.

The versioned JSON is portable for other clients such as Mobli. Saving
a draft does not enable it, import authentication, or synchronize it
with another client. Enable rules separately for the signed-in account.
