# Tests

The Node.js test suites mirror the feature areas in `features/`:

- `commits/` — commit formatting.
- `interface/` — shared GitHub interface behavior and styles.
- `notifications/` — inbox and notification behavior.
- `people/` — profile, nickname, and avatar behavior.
- `pull-requests/` — pull request controls and notices.
- `repositories/` — repository controls and navigation.
- `writing/spellcheck/` — spellcheck, ChatGPT integration, drafts, and images.

Name each suite by purpose without a `.test` suffix or a prefix that repeats its parent folder: for example, `repositories/hide-languages.cjs` and `writing/spellcheck/undo.cjs`.

Run all tests from the repository root with:

```sh
node scripts/run-tests.mjs
```

The launcher recursively passes every `.js` and `.cjs` file under `tests/` to Node’s built-in test runner. Keep JavaScript support files outside that tree so they are not treated as suites. To run one suite, pass its path to `node --test`.

Feature script paths come from `manifest.json`. The manifest-paths test checks that each referenced script exists after a rename.
