const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRoute, closedPull, closureActor, formatDate, fetchActor } = require('../../features/pull-requests/closure-details.js');

// Sanitized public regression evidence from stellar/stellar-docs#2232.
const path = '/stellar/stellar-docs/pull/2232';
const time = '2026-02-06T20:16:11Z';
const layout = {
  repository: { ownerLogin: 'stellar', name: 'stellar-docs' },
  pullRequest: { number: 2232, state: 'CLOSED', mergeCommitSha: null, closedTime: time, author: { login: 'not-the-closer' } },
};
const close = { eventType: 'closed' };
const timeline = {
  summary: { closed: { count: 1, events: [{ timestamp: time, user: { login: 'JFWooten4' }, additionalInfo: { issueEvent: close } }] } },
  timeline: [{ id: 'IssueEvent_22598874501', timestamp: time, user: { displayLogin: 'JFWooten4' }, additionalInfo: { issueEvent: close } }],
};
const candidate = closedPull(layout, parseRoute(path));

test('uses the actual PR route and exact latest closed timestamp, not the opener', () => {
  assert.equal(candidate.closedTime, time);
  assert.equal(closureActor(timeline, candidate), 'JFWooten4');
  assert.equal(closedPull(layout, parseRoute('/stellar/stellar-docs/pull/2233')), null);
  assert.equal(closedPull(layout, parseRoute('/elsewhere/stellar-docs/pull/2232')), null);
  assert.equal(parseRoute(path + '/changes'), null);
  assert.equal(closedPull({ ...layout, pullRequest: { ...layout.pullRequest, state: 'MERGED' } }, parseRoute(path)), null);
  assert.equal(closedPull({ ...layout, pullRequest: { ...layout.pullRequest, state: 'OPEN' } }, parseRoute(path)), null);
  assert.match(formatDate(time, 'en-US', 'America/New_York'), /Feb 6, 2026.*3:16:11 PM EST/);
});

test('matches the latest closure after a previous close and reopen', () => {
  const oldTime = '2026-02-06T20:15:59Z';
  const older = { ...timeline.timeline[0], id: 'IssueEvent_1', timestamp: oldTime, user: { displayLogin: 'other' } };
  const data = {
    summary: { closed: { count: 2, events: [{ timestamp: oldTime, user: { login: 'other' }, additionalInfo: { issueEvent: close } }, ...timeline.summary.closed.events] } },
    timeline: [older, { timestamp: '2026-02-06T20:16:02Z', additionalInfo: { issueEvent: { eventType: 'reopened' } } }, ...timeline.timeline],
  };
  assert.equal(closureActor(data, candidate), 'JFWooten4');
});

test('rejects mismatched, ambiguous, malformed, or non-closure data', () => {
  for (const mutate of [
    data => { data.timeline[0].user.displayLogin = 'wrong'; },
    data => { data.timeline[0].additionalInfo.issueEvent.eventType = 'merged'; },
    data => { data.timeline[0].timestamp = '2026-02-06T20:16:10Z'; },
    data => { data.timeline[0].id = 'wrong'; },
    data => { data.timeline.push(data.timeline[0]); },
    data => { data.summary.closed.events = []; },
    data => { data.timeline[0].user.displayLogin = 'https://evil.example'; },
  ]) {
    const data = structuredClone(timeline);
    mutate(data);
    assert.equal(closureActor(data, candidate), '');
  }
});

test('fetches only the current PR’s read-only same-origin timeline and rejects redirects', async () => {
  let called = 0;
  const fetch = async (url, options) => {
    called++;
    assert.equal(new URL(url).origin, 'https://github.com');
    assert.equal(new URL(url).pathname, path + '/page_data/catch_up');
    assert.equal(new URL(url).searchParams.get('since'), '2026-02-06T20:15:11.000Z');
    assert.equal(options.method, undefined);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'manual');
    return { ok: true, url, redirected: false, json: async () => timeline };
  };
  assert.equal(await fetchActor(candidate, fetch), 'JFWooten4');
  assert.equal(called, 1);
  assert.equal(await fetchActor({ ...candidate, path: 'https://evil.example' }, fetch), '');
  assert.equal(called, 1);
  assert.equal(await fetchActor(candidate, async url => ({ ok: true, url, redirected: true, json: async () => timeline })), '');
  assert.equal(await fetchActor(candidate, async () => { throw Error('offline'); }), '');
});
