const assert = require('node:assert/strict');
const test = require('node:test');
const { parsePolicy, matchPolicy } = require('../../features/notifications/rule-policy.js');
const { parseSubject, nativeControl } = require('../../features/notifications/inbox-rules.js');

const condition = (field, value, extra) => ({ field, operator: 'equals', value, ...extra });
const rule = (name, action, conditions, extra) => ({ name, action, conditions, enabled: true, match: 'all', ...extra });
const facts = { title: 'Build 12', repository: 'Team/Project', actor: 'dependabot[bot]', reason: 'subscribed' };

test('rules run in order, with AND, OR, and negative conditions', () => {
  const policy = parsePolicy({ version: 1, rules: [
    rule('Disabled', 'done', [condition('repository', 'Team/Project')], { enabled: false }),
    rule('Other team', 'done', [condition('repository', 'Team/Project', { negate: true })]),
    rule('Build', 'hide', [condition('title', '^Build [0-9][0-9]$', { operator: 'regex' }),
      condition('actor', 'different')], { match: 'any' }),
    rule('Fallback', 'read', [condition('repository', 'team/project')]),
  ] });
  assert.equal(matchPolicy(policy, facts).name, 'Build');
  assert.equal(matchPolicy(policy, { ...facts, title: 'Tests' }).name, 'Fallback');
});

test('missing actors, protected reasons, saved threads, and unknown exceptions fail closed', () => {
  const policy = parsePolicy({ version: 1, rules: [
    rule('Bot build', 'done', [condition('repository', 'Team/Project'), condition('actor', 'dependabot[bot]')],
      { exceptions: [condition('title', 'Build 99')] }),
  ] });
  assert.equal(matchPolicy(policy, facts).action, 'done');
  for (const override of [{ actor: undefined }, { title: undefined }, { reason: 'Review requested' },
    { reason: 'Mentioned' }, { reason: 'Assigned' }, { reason: undefined }, { saved: true }, { title: 'Build 99' }]) {
    assert.equal(matchPolicy(policy, { ...facts, ...override }), null);
  }
});

test('unsafe regex and invalid methods are rejected before activation', () => {
  for (const pattern of ['(a+)+$', 'a|b', 'a*', 'a{3,6}', '\\1']) {
    assert.throws(() => parsePolicy({ version: 1, rules: [
      rule('Invalid', 'hide', [condition('title', pattern, { operator: 'regex' })]),
    ] }));
  }
  assert.throws(() => parsePolicy({ version: 1, rules: [rule('Invalid', 'execute', [condition('title', 'x')])] }));
});

test('subject metadata requires a GitHub notification URL', () => {
  assert.equal(parseSubject('/Team/Project/pull/42?notification_referrer_id=12').subjectType, 'PullRequest');
  assert.equal(parseSubject('/Team/Project/issues/42?notification_referrer_id=12').repository, 'Team/Project');
  assert.equal(parseSubject('https://other.example/Team/Project/issues/42?notification_referrer_id=12'), null);
  assert.equal(parseSubject('/Team/Project/issues/42'), null);
});

function form({ path = '/notifications/beta/archive', ids = ['12'], label = 'Done', disabled = false, all = false } = {}) {
  const button = { disabled, textContent: label, getAttribute: () => null };
  return {
    button,
    getAttribute: name => name === 'method' ? 'post' : path,
    querySelectorAll: () => ids.map(value => ({ value })),
    querySelector: selector => selector.includes('mark_all') ? all : button,
  };
}

test('native actions require a single matching thread and an explicit Read action', () => {
  for (const state of [{ ids: ['11'] }, { ids: ['12', '13'] }, { ids: [] }, { all: true }, { disabled: true },
    { path: 'https://offsite.example/notifications/beta/archive' }]) {
    assert.equal(nativeControl({ querySelectorAll: () => [form(state)] }, { id: '12' }, 'done'), null);
  }
  const archived = form();
  const marked = form({ path: '/notifications/beta/mark', label: 'Mark as read' });
  const unread = form({ path: '/notifications/beta/mark', label: 'Mark as unread' });
  assert.equal(nativeControl({ querySelectorAll: () => [archived] }, { id: '12' }, 'done'), archived.button);
  assert.equal(nativeControl({ querySelectorAll: () => [unread, marked] }, { id: '12' }, 'read'), marked.button);
});
