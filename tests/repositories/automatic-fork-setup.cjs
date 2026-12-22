const test = require('node:test');
const assert = require('node:assert/strict');
const {
  forkSource, newRepositoryOwner, creationIntent, repositoryRoot,
  matchesNewFork, matchesNewRepository, labelMatches, findAboutDescription,
  findCreationName, matchesCreationNavigation,
} = require('../../features/repositories/automatic-fork-setup.js');

test('only recognizes GitHub fork creation routes', () => {
  assert.equal(forkSource('/upstream/project/fork'), 'upstream/project');
  assert.equal(forkSource('/upstream/project/fork/'), 'upstream/project');
  assert.equal(forkSource('/upstream/project/settings'), null);
  assert.equal(forkSource('/upstream/project'), null);
});

test('only recognizes a repository homepage, not settings or subpages', () => {
  assert.equal(repositoryRoot('/me/project'), 'me/project');
  assert.equal(repositoryRoot('/me/project/'), 'me/project');
  assert.equal(repositoryRoot('/me/project/settings'), null);
});

test('only accepts a freshly created fork of the exact expected parent', () => {
  const now = Date.parse('2026-10-24T18:00:00Z');
  const valid = {
    fork: true,
    parent: { full_name: 'Upstream/Project' },
    created_at: new Date(now - 60000).toISOString(),
  };
  assert.equal(matchesNewFork(valid, 'upstream/project', now), true);
  assert.equal(matchesNewFork({ ...valid, fork: false }, 'upstream/project', now), false);
  assert.equal(matchesNewFork({ ...valid, parent: { full_name: 'other/repo' } }, 'upstream/project', now), false);
  assert.equal(matchesNewFork({ ...valid, created_at: new Date(now - 3600000).toISOString() }, 'upstream/project', now), false);
  assert.equal(matchesNewFork({ ...valid, created_at: 'broken' }, 'upstream/project', now), false);
});

test('matches labels without mistaking similarly named controls', () => {
  const label = textContent => ({ textContent });
  assert.equal(labelMatches(label('Releases'), 'Releases'), true);
  assert.equal(labelMatches(label('Wikis  Enable repository wiki'), 'Wikis'), true);
  assert.equal(labelMatches(label('Automatically delete head branches'), 'Automatically delete head branches'), true);
  assert.equal(labelMatches(label('Release notes'), 'Releases'), false);
  assert.equal(labelMatches(label('Projects 2'), 'Wikis'), false);
});

test('finds the About description by its linked label when GitHub generates the input ID', () => {
  const description = {
    id: '_r_55_',
    matches: selector => selector.includes('input[type="text"]'),
  };
  const labels = [
    { textContent: 'Description preview', control: description },
    { textContent: 'Description', control: description },
  ];
  const dialog = {
    querySelector: () => null,
    querySelectorAll: selector => selector === 'label' ? labels : [],
    contains: field => field === description,
  };
  assert.equal(findAboutDescription(dialog), description);

  labels.pop();
  assert.equal(findAboutDescription(dialog), null);
});

test('recognizes only new repository creation routes', () => {
  assert.equal(newRepositoryOwner('/new'), '');
  assert.equal(newRepositoryOwner('/new/'), '');
  assert.equal(newRepositoryOwner('/organizations/example/repositories/new'), 'example');
  assert.equal(newRepositoryOwner('/orgs/example/repositories/new/'), 'example');
  assert.equal(newRepositoryOwner('/organizations/example/repositories'), null);
  assert.equal(newRepositoryOwner('/owner/repository'), null);
});

test('captures repository creation by name and organization when known', () => {
  assert.deepEqual(creationIntent('/new', ' Some.Project '), {
    kind: 'repository', name: 'Some.Project', owner: null,
  });
  assert.deepEqual(creationIntent('/organizations/TEAM/repositories/new', 'repo'), {
    kind: 'repository', name: 'repo', owner: 'TEAM',
  });
  assert.deepEqual(creationIntent('/upstream/project/fork', undefined), {
    kind: 'fork', source: 'upstream/project',
  });
  assert.equal(creationIntent('/new', ''), null);
  assert.equal(creationIntent('/new', '../invalid/name'), null);
  assert.equal(creationIntent('/elsewhere', 'repo'), null);
});

test('reads a repository name field with a generated ID from its associated label', () => {
  const field = { value: 'transcripts', matches: selector => selector === 'input[type="text"]' };
  const form = {
    querySelector: () => null,
    querySelectorAll: () => [
      { textContent: 'Repository description', control: field },
      { textContent: 'Repository name *', control: field },
    ],
  };
  assert.equal(findCreationName(form), field);
  assert.equal(findCreationName({ ...form, querySelectorAll: () => [] }), undefined);
});

test('accepts the prior same-origin creation URL when the redirect omits its referrer', () => {
  const page = { origin: 'https://github.com', referrer: '' };
  const path = '/new';
  assert.equal(matchesCreationNavigation({ ...page, previousUrl: 'https://github.com/new?owner=team' }, path), true);
  assert.equal(matchesCreationNavigation({ ...page, referrer: 'https://github.com/new' }, path), true);
  assert.equal(matchesCreationNavigation({ ...page, submittedHere: true }, path), true);
  assert.equal(matchesCreationNavigation({ ...page, previousUrl: 'https://example.com/new' }, path), false);
  assert.equal(matchesCreationNavigation({ ...page, previousUrl: 'https://github.com/team/repo' }, path), false);
  assert.equal(matchesCreationNavigation(page, path), false);
});

test('only accepts a fresh non-fork repository with the expected name and owner', () => {
  const now = Date.parse('2026-10-30T16:00:00Z');
  const valid = {
    full_name: 'TEAM/Repository', fork: false,
    created_at: new Date(now - 60000).toISOString(),
  };
  const expected = { name: 'repository', owner: 'team' };
  assert.equal(matchesNewRepository(valid, expected, now), true);
  assert.equal(matchesNewRepository({ ...valid, fork: true }, expected, now), false);
  assert.equal(matchesNewRepository({ ...valid, full_name: 'team/other' }, expected, now), false);
  assert.equal(matchesNewRepository({ ...valid, full_name: 'other/repository' }, expected, now), false);
  assert.equal(matchesNewRepository({ ...valid, created_at: new Date(now - 3600000).toISOString() }, expected, now), false);
  assert.equal(matchesNewRepository({ ...valid, created_at: 'broken' }, expected, now), false);
  assert.equal(matchesNewRepository(valid, { name: 'repository', owner: null }, now), true);
  assert.equal(matchesNewRepository(valid, { name: '' }, now), false);
});

const { matchesPrivateCreation, setCheckbox } = require('../../features/repositories/automatic-fork-setup.js');

test('private setup requires a recent creation redirect, matching identity, and edit access', () => {
  const now = Date.parse('2026-11-05T18:00:00Z');
  const pending = { kind: 'repository', name: 'FOSS', owner: 'AM-only', createdAt: now - 1000 };
  const page = {
    repository: 'AM-only/FOSS', isPrivate: 'true', isFork: 'false',
    canEdit: true, fromCreation: true,
  };
  assert.equal(matchesPrivateCreation('AM-only/FOSS', pending, page, now), true);
  assert.equal(matchesPrivateCreation('other/FOSS', pending, page, now), false);
  assert.equal(matchesPrivateCreation('AM-only/other', pending, page, now), false);
  for (const change of [
    { repository: 'other/FOSS' }, { isPrivate: 'false' }, { isFork: 'true' },
    { canEdit: false }, { fromCreation: false }, { isFork: undefined },
  ]) assert.equal(matchesPrivateCreation('AM-only/FOSS', pending, { ...page, ...change }, now), false);
  for (const change of [
    { createdAt: now - 120001 }, { createdAt: now + 1000 },
    { kind: 'fork' }, { name: 'other' }, { createdAt: NaN },
  ]) assert.equal(matchesPrivateCreation('AM-only/FOSS', { ...pending, ...change }, page, now), false);
});

test('disabled wiki already off satisfies the preference without a warning or click', () => {
  const field = {
    type: 'checkbox', checked: false, disabled: true,
    getAttribute() { return null; },
    click() { throw Error('Unavailable controls must not be clicked'); },
  };
  assert.equal(setCheckbox(field, false), true);
  assert.equal(setCheckbox(field, true), false);
});

const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const setupSource = readFileSync(
  require.resolve('../../features/repositories/automatic-fork-setup.js'), 'utf8',
);

async function runForkSettings({ checked, savedChecked, enabled = true, path = '/me/fork/settings' }) {
  let now = Date.now();
  let issueClicks = 0;
  let savedReads = 0;
  const pending = 'fractured:new-fork-setup-pending';
  const result = 'fractured:new-fork-setup-result';
  const storage = new Map([[pending, JSON.stringify({
    stage: 'settings', repository: 'me/fork', kind: 'fork', createdAt: now, warnings: [],
  })]]);
  function checkbox(value, onClick) {
    return {
      type: 'checkbox', checked: value, getAttribute() { return null; },
      click() { this.checked = !this.checked; onClick?.(); },
    };
  }
  const issue = checkbox(checked, () => { issueClicks++; });
  const savedIssue = checkbox(savedChecked);
  const matchedNames = {
    'repository[has_projects]': checkbox(false),
    'repository[has_wiki]': checkbox(false),
    'repository[delete_branch_on_merge]': checkbox(true),
  };
  const namedField = selector => matchedNames[/^input\[name="(.+)"\]$/.exec(selector)?.[1]];
  const document = {
    readyState: 'complete', addEventListener() {},
    querySelector: namedField,
    querySelectorAll: () => [{ textContent: 'Issues Track bugs and tasks', control: issue }],
  };
  const savedDocument = {
    querySelector: namedField,
    querySelectorAll: () => [{ textContent: 'Issues', htmlFor: 'saved-issues', querySelector: () => null }],
    getElementById: id => id === 'saved-issues' ? savedIssue : null,
  };
  const navigations = [];
  vm.runInNewContext(setupSource, {
    window: { addEventListener() {} }, document, URL,
    chrome: { storage: { local: { async get() { return { autoSetupNewForks: enabled }; } } } },
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    location: { pathname: path, assign: destination => navigations.push(destination) },
    Date: { now: () => now },
    setTimeout(callback, duration) { now += duration; queueMicrotask(callback); },
    async fetch(url, options) {
      assert.equal(url, '/me/fork/settings');
      assert.equal(options.cache, 'no-store');
      savedReads++;
      return { ok: true, url: 'https://github.com' + url, async text() { return ''; } };
    },
    DOMParser: class { parseFromString() { return savedDocument; } },
  });
  await new Promise(resolve => setImmediate(resolve));
  return { issueClicks, savedReads, navigations, result: JSON.parse(storage.get(result) || 'null') };
}

test('new fork setup enables Issues only when off and verifies the saved settings', async () => {
  const initialOff = await runForkSettings({ checked: false, savedChecked: true });
  assert.equal(initialOff.issueClicks, 1);
  assert.equal(initialOff.savedReads, 1);
  assert.deepEqual(initialOff.navigations, ['/me/fork']);
  assert.deepEqual(initialOff.result.warnings, []);
  const initialOn = await runForkSettings({ checked: true, savedChecked: true });
  assert.equal(initialOn.issueClicks, 0);
  assert.deepEqual(initialOn.result.warnings, []);
});

test('new fork setup reports when Issues fails to persist', async () => {
  const outcome = await runForkSettings({ checked: false, savedChecked: false });
  assert.equal(outcome.issueClicks, 1);
  assert.deepEqual(outcome.result.warnings, ['Issues did not persist']);
});

test('Issues setup stays gated by the preference and exact repository settings page', async () => {
  for (const options of [{ enabled: false }, { path: '/other/repo/settings' }]) {
    const outcome = await runForkSettings({ checked: false, savedChecked: false, ...options });
    assert.equal(outcome.issueClicks, 0);
    assert.equal(outcome.savedReads, 0);
    assert.equal(outcome.result, null);
  }
});
