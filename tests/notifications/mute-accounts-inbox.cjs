const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../../features/notifications/mute-accounts-inbox.js'), 'utf8');
const {
  normalizeAccount, accountFromHref, isMutedActor, notificationParticipants,
  isMutedAccountNotification, isInbox, notificationLink, notificationComment, notificationId, doneButton, createDoneRequest,
  cleanMergedBranch, pruneExpiredEntries, closedPullCandidate, verifiedCloseActor, fetchClosedActor,
} = require('../../features/notifications/mute-accounts-inbox.js');
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('cleans up only the verified, unchanged fork branch named in a merge notification', async () => {
  const path = '/upstream/project/pull/12';
  const head = '/my-fork/project/tree/fix/branch';
  const oid = 'a'.repeat(40);
  const mergeOid = 'b'.repeat(40);
  const pull = {
    number: 12, state: 'MERGED', author: { login: 'my-alt' },
    headRepositoryOwnerLogin: 'my-fork', headRepositoryName: 'project',
    headBranch: 'fix/branch', headSha: oid, mergeCommitSha: mergeOid,
  };

  async function run({ author = 'my-alt', tip = oid, eventType = 'merged', allowed = true,
    targetPath = head, mergedHead = oid, current = true, priorMerge = mergeOid, postOk = true } = {}) {
    const calls = [];
    let posted = false;
    const response = json => ({ ok: true, json: async () => json });
    const deleted = await cleanMergedBranch({
      activity: { kind: 'merge', path, id: 'IssueEvent_42' },
      timestamp: '2026-12-03T21:48:01Z',
      authors: new Set(['my-alt']),
      current: () => current,
      readLayout: () => ({
        repository: { ownerLogin: 'upstream', name: 'project' },
        pullRequest: {
          ...pull, author: { login: author }, mergeCommitSha: priorMerge,
          headRepositoryOwnerLogin: targetPath === head ? 'my-fork' : 'upstream',
        },
      }),
      fetchPage: async (url, { method = 'GET' } = {}) => {
        calls.push([method, url]);
        if (url.startsWith(path + '/page_data/catch_up?')) return response({
          timeline: [{ id: 'IssueEvent_42', additionalInfo: {
            issueEvent: { eventType, commitOid: mergeOid, checksCommitOid: mergedHead },
          } }],
        });
        if (url === path) return { ok: true, text: async () => '' };
        if (url === path + '/page_data/merge_box') return response({
          pullRequest: { state: 'MERGED', headRefName: pull.headBranch, viewerCanDeleteHeadRef: allowed },
        });
        if (url === head) return posted ? { status: 404 } : response({
          payload: { codeViewTreeRoute: { refInfo: { refType: 'branch', name: pull.headBranch, currentOid: tip } } },
        });
        if (method === 'POST' && url === path + '/page_data/delete_head_ref') {
          posted = true;
          return { ok: postOk };
        }
        assert.fail('Unexpected request ' + url);
      },
    });
    return { deleted, calls };
  }

  const success = await run();
  assert.equal(success.deleted, true);
  assert.deepEqual(success.calls.slice(-2), [['POST', path + '/page_data/delete_head_ref'], ['GET', head]]);
  for (const scenario of [
    { author: 'someone-else' }, { tip: 'c'.repeat(40) }, { eventType: 'closed' }, { allowed: false },
    { targetPath: '/upstream/project' }, { mergedHead: undefined, priorMerge: 'c'.repeat(40) },
    { mergedHead: 'c'.repeat(40) }, { current: false },
  ]) {
    const result = await run(scenario);
    assert.equal(result.deleted, false);
    assert.ok(result.calls.every(([method]) => method === 'GET'));
  }
  assert.equal((await run({ postOk: false })).deleted, false);
});

function row(avatars = [], { more = '', saved = false, actor = null, id = '123', button = null, form = null, href = null, reason = '', timestamp = '2026-11-06T16:00:00Z' } = {}) {
  const attributes = new Map([['data-notification-id', id]]);
  if (actor) attributes.set('data-notification-actor', actor);
  const links = avatars.map((href) => ({ getAttribute: () => href }));
  const stack = { textContent: more };
  const checkedButton = button || { disabled: false, clicks: 0, click() { this.clicks++; } };
  const doneForm = form || {
    getAttribute: () => '/notifications/beta/archive',
    querySelector: (selector) => selector === 'button[type="submit"]' ? checkedButton : null,
  };
  return {
    attributes, checkedButton, doneForm,
    classList: { contains: (name) => name === 'notification-starred' && saved },
    getAttribute: (name) => attributes.get(name) || null,
    querySelector: (selector) => {
      if (selector === '.AvatarStack') return stack;
      if (selector.startsWith('.notification-starred')) return saved ? {} : null;
      if (selector === 'input[name="notification_ids[]"]') return null;
      if (selector === 'relative-time') return { getAttribute: () => timestamp };
      if (selector === 'form[action="/notifications/beta/archive"]') return doneForm;
      if (selector === 'a[href*="notification_referrer_id="]' && href) return { getAttribute: () => href };
      return null;
    },
    querySelectorAll: (selector) => {
      if (selector === '.AvatarStack-body a[href]') return links;
      if (selector === 'form[action]') return [doneForm];
      if (selector.startsWith('[data-testid="notification-reason"]') && reason)
        return [{ textContent: reason, closest: () => null }];
      return [];
    },
  };
}

test('normalizes app logins and does not mistake repository paths for account names', () => {
  assert.equal(normalizeAccount('@Vercel[bot]'), 'vercel[bot]');
  assert.equal(normalizeAccount('https://github.com/apps/Vercel'), 'vercel');
  assert.equal(normalizeAccount('pony-factor/repo'), '');
  assert.equal(accountFromHref('/apps/vercel'), 'vercel[bot]');
  assert.equal(accountFromHref('/kefania-pony%5Bbot%5D'), 'kefania-pony[bot]');
  assert.equal(accountFromHref('/pony-factor/repo/pull/1'), null);
  assert.equal(isMutedActor('vercel[bot]', new Set(['vercel'])), true);
});

test('leaves human participation, hidden avatars, unknown actors and saved notifications intact', () => {
  const muted = new Set(['vercel[bot]', 'kefania-pony[bot]']);
  assert.deepEqual(notificationParticipants(row(['/apps/vercel', '/kefania-pony%5Bbot%5D'])), ['vercel[bot]', 'kefania-pony[bot]']);
  assert.equal(isMutedAccountNotification(row(['/apps/vercel']), muted), true);
  assert.equal(isMutedAccountNotification(row(['/apps/vercel', '/alice']), muted), false);
  assert.equal(isMutedAccountNotification(row(['/apps/vercel'], { more: '+2' }), muted), false);
  assert.equal(isMutedAccountNotification(row(['/apps/vercel', '/unknown/repo']), muted), false);
  assert.equal(isMutedAccountNotification(row(['/apps/vercel'], { saved: true }), muted), false);
  assert.equal(isMutedAccountNotification(row([], { actor: 'vercel[bot]' }), muted), false);
});

test('acts on filtered inboxes and skips Done and Saved views', () => {
  const location = { hostname: 'github.com', pathname: '/notifications', search: '' };
  assert.equal(isInbox(location), true);
  assert.equal(isInbox({ ...location, search: '?query=is%3Aunread' }), true);
  assert.equal(isInbox({ ...location, search: '?query=org%3Ablocktransfer' }), true);
  assert.equal(isInbox({ ...location, search: '?query=org%3Ablocktransfer+is%3Asaved' }), false);
  assert.equal(isInbox({ ...location, search: '?query=is%3Adone' }), false);
  assert.equal(isInbox({ ...location, pathname: '/pony-factor/repo/pull/1' }), false);
});

test('only follows a GitHub issue or pull request notification permalink', () => {
  const href = '/blocktransfer/issuer-disclosures/pull/12?notification_referrer_id=NT_example&notifications_query=org%3Ablocktransfer#issuecomment-123';
  const comment = (href) => notificationComment(notificationLink(row([], { href })));
  assert.deepEqual(comment(href), {
    path: '/blocktransfer/issuer-disclosures/pull/12',
    id: 'issuecomment-123',
  });
  assert.equal(comment('https://example.com' + href), null);
  assert.equal(comment(href.replace('#issuecomment-123', '#event-123')), null);
});

test('requires a per-thread Done form, a GitHub notification ID and CSRF token', () => {
  const bot = row(['/apps/vercel']);
  const page = { querySelector: () => null };
  assert.equal(notificationId(bot), '123');
  assert.equal(doneButton(bot), bot.checkedButton);
  assert.equal(createDoneRequest(bot, page), null);
  const form = {
    getAttribute: () => '/notifications/beta/archive',
    querySelector: (selector) => {
      if (selector === 'button[type="submit"]') return bot.checkedButton;
      if (selector === 'input[name="authenticity_token"]') return { value: 'secret-test-token' };
      return null;
    },
  };
  const trusted = row(['/apps/vercel'], { form });
  assert.equal(createDoneRequest(trusted, page).toString(), 'authenticity_token=secret-test-token&notification_ids%5B%5D=123');
  const opaqueId = row(['/apps/vercel'], { form, id: 'NT_kwHO_123-abc' });
  assert.equal(createDoneRequest(opaqueId, page).get('notification_ids[]'), 'NT_kwHO_123-abc');
  assert.equal(createDoneRequest(row(['/apps/vercel'], { form, id: 'all' }), page), null);
});

test('uses native Done for muted comment authors, mergers and commit ranges in a filtered inbox', async () => {
  const linkedComment = (pr, comment) => `/blocktransfer/issuer-disclosures/pull/${pr}?notification_referrer_id=NT_example#issuecomment-${comment}`;
  const linkedEvent = (event) => `/blocktransfer/issuer-disclosures/pull/20?notification_referrer_id=NT_example#event-${event}`;
  const base = 'a'.repeat(40);
  const head = 'b'.repeat(40);
  const linkedRange = (pr) => `/blocktransfer/issuer-disclosures/pull/${pr}/changes/${base}..${head}?notification_referrer_id=NT_example`;
  const singleChange = `/blocktransfer/issuer-disclosures/pull/23/changes/${head}`;
  const directCommit = `/blocktransfer/issuer-disclosures/commit/${head}`;
  const mixed = ['/apps/netlify', '/contributor'];
  const lindsey = ['/apps/lindsey-pony', '/contributor'];
  const rows = [
    row(['/apps/vercel']),
    row(['/bob', '/apps/vercel'], { id: '127' }),
    row(['/alice'], { id: '125' }),
    row(['/alice'], { id: '141', href: '/owner/repo/pull/31?notification_referrer_id=NT_31' }),
    row(['/priority-user'], { id: '142', href: '/owner/repo/issues/12?notification_referrer_id=NT_142' }),
    row(['/kefania-pony%5Bbot%5D'], { id: '124' }),
    row(mixed, { id: 'NT_kwHO_123-abc', more: '+1', href: linkedComment(12, 123) }),
    row(mixed, { id: '129', href: linkedComment(8, 456) }),
    row(mixed, { id: '130', href: linkedComment(7, 789) }),
    row(mixed, { id: '131', saved: true, href: linkedComment(6, 123) }),
    row(lindsey, { id: '132', href: linkedEvent(101) }),
    row(lindsey, { id: '133', href: linkedEvent(102) }),
    row(['/apps/lindsey-pony'], { id: '134', href: linkedEvent(103) }),
    row(lindsey, { id: '135', href: linkedRange(21) }),
    row(lindsey, { id: '136', href: linkedRange(22) }),
    row(lindsey, { id: '137', href: singleChange + '?notification_referrer_id=NT_example' }),
    row(lindsey, { id: '138', href: directCommit + '?notification_referrer_id=NT_example' }),
    row(lindsey, { id: '139', href: directCommit + '?notification_referrer_id=NT_example#commitcomment-1' }),
  ];
  let settings = { mutedInboxAccounts: [] };
  let viewer = '';
  const handlers = {};
  const timers = new Map();
  let id = 0;
  const location = new URL('https://github.com/notifications?query=org%3Ablocktransfer');
  const fetched = [];
  const document = {
    documentElement: {},
    hidden: false,
    querySelector: (selector) => selector === 'meta[name="user-login"]' ? { content: viewer } : null,
    querySelectorAll: () => rows,
    addEventListener: (name, fn) => { handlers[name] = fn; },
  };
  const window = {
    location,
    setTimeout: (fn) => { timers.set(++id, fn); return id; },
    clearTimeout: (key) => timers.delete(key),
    setInterval() {},
    async fetch(url, settings) {
      fetched.push([url, settings.credentials]);
      if (url.startsWith('/stellar/stellar-docs/pull/3243/changes/')) return { ok: false };
      if (url.startsWith('/stellar/stellar-docs/commit/')) {
        return { ok: true, json: async () => ({ payload: { commitRoute: {
          commit: { oid: head, parents: [base], authors: [{ login: 'Viewer' }, { login: 'codex' }], committer: { login: 'Viewer' } },
        } } }) };
      }
      if (settings.headers?.Accept === 'application/json' && url === directCommit) {
        return { ok: true, json: async () => ({ payload: { commitRoute: {
          commit: { oid: head, authors: [{ login: 'lindsey-pony[bot]' }] },
        } } }) };
      }
      if (url.includes('/page_data/catch_up?')) {
        return { ok: true, json: async () => ({ timeline: [
          { id: 'IssueEvent_101', user: { displayLogin: 'lindsey-pony[bot]' }, additionalInfo: { issueEvent: { eventType: 'merged' } } },
          { id: 'IssueEvent_102', user: { displayLogin: 'contributor' }, additionalInfo: { issueEvent: { eventType: 'merged' } } },
          { id: 'IssueEvent_103', user: { displayLogin: 'lindsey-pony[bot]' }, additionalInfo: { issueEvent: { eventType: 'closed' } } },
        ] }) };
      }
      if (settings.headers?.Accept === 'application/json' && url.includes('/changes/')) {
        const commits = [
          { oid: base, actorLogin: 'contributor' },
          { oid: 'c'.repeat(40), actorLogin: url.includes('/21/') ? 'lindsey-pony[bot]' : 'contributor' },
          { oid: head, actorLogin: 'lindsey-pony[bot]' },
        ];
        return { ok: true, json: async () => ({ payload: { pullRequestsChangesWithRangeRoute: {
          comparison: { selectedRange: { baseOid: base, headOid: head } }, commits, commit: { oid: head },
        } } }) };
      }
      const bot = url.endsWith('/12') && settings.credentials === 'omit';
      const human = url.endsWith('/8');
      const authors = bot ? { 'issuecomment-123': '/apps/netlify' } : human ? { 'issuecomment-456': '/bob' } : {};
      return { ok: true, text: async () => JSON.stringify(authors) };
    },
  };
  const runTimers = async () => {
    const todo = [...timers.values()];
    timers.clear();
    todo.forEach((fn) => fn());
    await flush();
  };
  vm.runInNewContext(script, {
    fracturedPriorityNotifications: require('../../features/notifications/priority.js'),
    window, document, chrome: { storage: {
      local: { get: async () => settings },
      onChanged: { addListener: (fn) => { handlers.storage = fn; } },
    } },
    URL, URLSearchParams, Date,
    DOMParser: class {
      parseFromString(text) {
        const authors = JSON.parse(text);
        return {
          getElementById: (key) => authors[key] ? {
            querySelector: (selector) => selector === '.timeline-comment-header a.author[href]'
              ? { getAttribute: () => authors[key] } : null,
          } : null,
        };
      }
    },
    MutationObserver: class { observe() {} },
  });
  await flush();
  await runTimers();
  assert.deepEqual(rows.map((r) => r.checkedButton.clicks), Array(rows.length).fill(0));

  settings = { muteInboxAccountsEnabled: false, priorityPullRequests: ['owner/repo#31'], priorityInboxAccounts: ['priority-user'], mutedInboxAccounts: ['vercel[bot]', 'kefania-pony[bot]', 'alice', 'netlify', 'lindsey-pony', 'priority-user'] };
  handlers.storage({ mutedInboxAccounts: {} }, 'local');
  await flush();
  await runTimers();
  const expected = [1, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0];
  assert.deepEqual(rows.map((r) => r.checkedButton.clicks), expected);
  assert.deepEqual(fetched, [
    ['/blocktransfer/issuer-disclosures/pull/12', 'same-origin'],
    ['/blocktransfer/issuer-disclosures/pull/12', 'omit'],
    ['/blocktransfer/issuer-disclosures/pull/8', 'same-origin'],
    ['/blocktransfer/issuer-disclosures/pull/7', 'same-origin'],
    ['/blocktransfer/issuer-disclosures/pull/7', 'omit'],
    ...Array.from({ length: 3 }, () => ['/blocktransfer/issuer-disclosures/pull/20/page_data/catch_up?since=2026-11-06T15%3A55%3A00.000Z', 'same-origin']),
    [linkedRange(21).split('?')[0], 'same-origin'],
    [linkedRange(22).split('?')[0], 'same-origin'],
    [singleChange, 'same-origin'],
    [directCommit, 'same-origin'],
  ]);

  rows.push(row(['/alice'], { id: '126' }));
  settings = { mutedInboxAccounts: [] };
  handlers.storage({ mutedInboxAccounts: {} }, 'local');
  await flush();
  await runTimers();
  assert.deepEqual(rows.map((r) => r.checkedButton.clicks), [...expected, 0]);

  viewer = 'Viewer';
  const participants = ['/viewer', '/apps/mintlify', '/starlight-pony'];
  const stellarRange = '/stellar/stellar-docs/pull/3243/changes/';
  const referrer = '?notification_referrer_id=NT_example';
  const ownCommit = row(participants, { id: '140', href: stellarRange + base + '..' + head + referrer });
  const unverifiedRange = row(participants, { id: '141', href: stellarRange + 'd'.repeat(40) + '..' + head + referrer });
  const participantOnly = row(['/viewer'], { id: '142' });
  const saved = row(participants, { id: '143', saved: true, href: stellarRange + base + '..' + head + referrer });
  rows.push(ownCommit, unverifiedRange, participantOnly, saved);
  handlers['turbo:load']();
  await runTimers();
  assert.deepEqual(rows.slice(-4).map((r) => r.checkedButton.clicks), [1, 0, 0, 0]);
});

test('notification retry cache discards expired attempts but retains active retry windows', () => {
  const now = 600000;
  const attempts = new Map([['expired', 299999], ['boundary', 300000], ['recent', 300001]]);
  pruneExpiredEntries(attempts, time => time, now);
  assert.deepEqual([...attempts.keys()], ['recent']);
  const actors = new Map([['old', { time: 0, result: 'old' }], ['new', { time: now, result: 'new' }]]);
  pruneExpiredEntries(actors, entry => entry.time, now);
  assert.deepEqual([...actors.keys()], ['new']);
});

test('plain state-change PR links only use the reason label, not participant or title text', () => {
  const url = new URL('https://github.com/example/project/pull/12?notification_referrer_id=NT_demo');
  const fixture = (text, inTitle) => ({ querySelectorAll: () => [{ textContent: text, closest: () => inTitle }] });
  assert.deepEqual(closedPullCandidate(fixture('state change', false), url), { path: '/example/project/pull/12' });
  assert.equal(closedPullCandidate(fixture('state change', true), url), null);
  assert.equal(closedPullCandidate(fixture('comment', false), url), null);
  assert.equal(closedPullCandidate(fixture('state change', false), new URL(url.href + '#event-42')), null);
});

test('close actor requires exact current closed PR, matching timestamp, and consistent timeline evidence', async () => {
  const candidate = { path: '/example/project/pull/12' };
  const timestamp = '2026-12-13T17:35:01Z';
  const layout = { repository: { ownerLogin: 'example', name: 'project' },
    pullRequest: { number: 12, state: 'CLOSED', mergeCommitSha: null, author: { login: 'not-actor' } } };
  const fields = { timestamp, additionalInfo: { issueEvent: { eventType: 'closed' } } };
  const timeline = { summary: { closed: { count: 1, events: [{ ...fields, user: { login: 'Viewer' } }] } },
    timeline: [{ ...fields, id: 'IssueEvent_42', user: { displayLogin: 'Viewer' } }] };
  assert.equal(verifiedCloseActor(layout, timeline, candidate, timestamp), 'viewer');
  for (const [page, data, time] of [
    [{ ...layout, pullRequest: { ...layout.pullRequest, state: 'MERGED' } }, timeline, timestamp],
    [{ ...layout, pullRequest: { ...layout.pullRequest, mergeCommitSha: 'a'.repeat(40) } }, timeline, timestamp],
    [{ ...layout, pullRequest: { ...layout.pullRequest, number: 13 } }, timeline, timestamp],
    [layout, timeline, '2026-12-13T17:35:02Z'],
    [layout, { ...timeline, summary: { closed: { ...timeline.summary.closed, count: 2 } } }, timestamp],
    [layout, { ...timeline, timeline: [...timeline.timeline, { ...fields, id: 'IssueEvent_43' }] }, timestamp],
    [layout, { ...timeline, timeline: [{ ...timeline.timeline[0], user: { displayLogin: 'different-human' } }] }, timestamp],
  ]) assert.equal(verifiedCloseActor(page, data, candidate, time), '');
  const calls = [];
  const fetchPage = async (path, options) => {
    calls.push([path, options]);
    return { ok: true, redirected: false, url: 'https://github.com' + path,
      json: async () => timeline, text: async () => '' };
  };
  assert.equal(await fetchClosedActor(candidate, timestamp, fetchPage, () => layout), 'viewer');
  assert.deepEqual(calls, [
    [candidate.path + '/page_data/catch_up?since=2026-12-13T17%3A30%3A01.000Z', undefined],
    [candidate.path, { html: true }],
  ]);
  assert.equal(await fetchClosedActor(candidate, timestamp, async path =>
    ({ ...(await fetchPage(path)), redirected: true }), () => layout), '');
});

test('synthetic inbox marks only the current viewer’s verified close using its existing per-row action', async () => {
  const timestamp = '2026-12-13T17:35:01Z';
  const rows = Array.from({ length: 5 }, (_, i) => row(['/other-human', '/viewer'], {
    id: String(120 + i), href: '/example/project/pull/' + (12 + i) + '?notification_referrer_id=NT_demo',
    reason: 'state change', timestamp: i === 4 ? '2026-12-13T17:35:02Z' : timestamp, saved: i === 3,
  }));
  const fields = { timestamp, additionalInfo: { issueEvent: { eventType: 'closed' } } };
  const requests = [];
  const timers = new Map();
  let timer = 0;
  const doc = {
    documentElement: {},
    querySelector: selector => selector === 'meta[name="user-login"]' ? { content: 'Viewer' } : null,
    querySelectorAll: () => rows,
    addEventListener() {},
  };
  const window = {
    location: new URL('https://github.com/notifications'),
    setInterval() {},
    setTimeout(fn) { timers.set(++timer, fn); return timer; },
    clearTimeout(id) { timers.delete(id); },
    async fetch(path, options) {
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'manual');
      assert.doesNotMatch(path, /notification_referrer_id|archive|delete_head_ref/);
      requests.push(path);
      const id = Number(/\/pull\/(\d+)/.exec(path)[1]);
      const user = id === 13 ? 'other-human' : 'Viewer';
      return { ok: true, url: 'https://github.com' + path, redirected: false,
        json: async () => ({ summary: { closed: { count: 1, events: [{ ...fields, user: { login: user } }] } },
          timeline: [{ ...fields, id: 'IssueEvent_42', user: { displayLogin: user } }] }),
        text: async () => JSON.stringify({ payload: { pullRequestsLayoutRoute: {
          repository: { ownerLogin: 'example', name: 'project' },
          pullRequest: { number: id, state: id === 14 ? 'MERGED' : 'CLOSED', mergeCommitSha: null },
        } } }),
      };
    },
  };
  vm.runInNewContext(script, {
    window, document: doc, AbortSignal, URL, URLSearchParams,
    chrome: { storage: { local: { get: async () => ({ mutedInboxAccounts: [] }) },
      onChanged: { addListener() {} } } },
    MutationObserver: class { observe() {} },
    DOMParser: class {
      parseFromString(html) { return { querySelector: () => ({ textContent: html }) }; }
    },
  });
  await flush();
  [...timers.values()].forEach(fn => fn());
  await flush();
  assert.deepEqual(rows.map(r => r.checkedButton.clicks), [1, 0, 0, 0, 0]);
  assert.ok(requests.every(url => !url.includes('/pull/15')));
});
