(() => {
  'use strict';

  const fields = new Set(['repository', 'organization', 'reason', 'subjectType', 'title', 'actor']);
  const actions = new Set(['read', 'done', 'hide']);
  const protectedReasons = new Set(['mention', 'team_mention', 'assign', 'review_requested']);
  const key = value => value.trim().toLowerCase().replace(/[ -]+/g, '_');
  const reasons = new Map([
    ['mentioned', 'mention'], ['team_mentioned', 'team_mention'],
    ['assigned', 'assign'], ['review_requested', 'review_requested'],
    ['review_request', 'review_requested'], ['subscribed', 'subscribed'],
  ]);

  function reasonKey(value) { return reasons.get(key(value)) || key(value); }

  function safeRegex(value) {
    // No groups, alternatives, backreferences, or repetitions. Keep title
    // regex evaluation bounded even on long or adversarial notification titles.
    if (!/^(?:\\[.^$`*+?()[\]{}|\\-]|\[[A-Za-z0-9 _-]{1,32}\]|[A-Za-z0-9 _.,:!@#^$-])+$/u.test(value)) {
      throw new TypeError('Use a bounded title regex: anchors, dots, and character classes are supported; repetitions and groups are not.');
    }
    return new RegExp(value, 'iu');
  }

  function parseCondition(input) {
    if (!input || !fields.has(input.field)
      || !['equals', 'contains', 'regex'].includes(input.operator)
      || typeof input.value !== 'string' || !input.value.trim() || input.value.length > 120
      || (input.operator === 'regex' && input.field !== 'title')
      || (input.negate !== undefined && typeof input.negate !== 'boolean')) {
      throw new TypeError('Invalid notification condition.');
    }
    const condition = { field: input.field, operator: input.operator, value: input.value.trim(), negate: input.negate === true };
    if (condition.operator === 'regex') safeRegex(condition.value);
    return condition;
  }

  function parsePolicy(input) {
    if (!input || input.version !== 1 || !Array.isArray(input.rules) || input.rules.length > 30
      || (input.protectPriority !== undefined && typeof input.protectPriority !== 'boolean')) {
      throw new TypeError('Expected a version 1 policy with at most 30 rules.');
    }
    const names = new Set();
    const rules = input.rules.map(rule => {
      if (!rule || typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > 80 ||
          names.has(rule.name.trim()) || typeof rule.enabled !== 'boolean' ||
          !['all', 'any'].includes(rule.match) || !actions.has(rule.action) ||
          !Array.isArray(rule.conditions) || !rule.conditions.length || rule.conditions.length > 12 ||
          (rule.exceptions !== undefined && (!Array.isArray(rule.exceptions) || rule.exceptions.length > 12))) {
        throw new TypeError('Invalid rule. Names must be unique and each rule needs 1–12 conditions.');
      }
      names.add(rule.name.trim());
      return { name: rule.name.trim(), enabled: rule.enabled, match: rule.match, action: rule.action,
        conditions: rule.conditions.map(parseCondition), exceptions: (rule.exceptions || []).map(parseCondition) };
    });
    return { version: 1, protectPriority: input.protectPriority !== false, rules };
  }

  function compare(condition, facts) {
    const fact = facts[condition.field];
    if (typeof fact !== 'string' || !fact.trim()) return null;
    const fold = condition.field === 'reason' ? reasonKey : value => value.trim().toLowerCase();
    const value = fold(condition.value);
    const actual = fold(fact);
    const match = condition.operator === 'regex' ? safeRegex(condition.value).test(fact.slice(0, 512))
      : condition.operator === 'contains' ? actual.includes(value) : actual === value;
    return condition.negate ? !match : match;
  }

  function matchPolicy(policy, facts) {
    if (facts.saved || (policy.protectPriority && (!facts.reason || protectedReasons.has(reasonKey(facts.reason))))) return null;
    for (const rule of policy.rules) {
      if (!rule.enabled) continue;
      const hit = rule.conditions.map(condition => compare(condition, facts));
      const matches = !hit.includes(null) && (rule.match === 'all' ? hit.every(Boolean) : hit.some(Boolean));
      // Missing exception metadata is not proof that an exception does not apply.
      if (matches && rule.exceptions.every(condition => compare(condition, facts) === false)) return rule;
    }
    return null;
  }

  const api = { parsePolicy, matchPolicy, reasonKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.fracturedNotificationPolicy = api;
})();
