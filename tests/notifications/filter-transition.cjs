'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { filter, matchesRows, repository } = require('../../features/notifications/filter-transition.js');

const url = (query) => new URL('/notifications?' + new URLSearchParams({ query }), 'https://github.com');
const row = (label, links = []) => ({
  querySelector: () => label ? { textContent: label } : null,
  querySelectorAll: () => links.map(href => ({ getAttribute: () => href })),
});

test('only same-host inbox repository or organization filters are scoped', () => {
  assert.equal(filter(url('is:unread')).scope, '');
  assert.equal(filter(url('org:ACME repo:"ACME/Docs"')).scope, 'org:acme repo:acme/docs');
  assert.equal(filter(url('-repo:acme/docs')).scope, '');
  assert.equal(filter(new URL('https://outside.example/notifications?query=org:acme')), null);
  assert.equal(filter(new URL('https://github.com/issues?query=org:acme')), null);
});

test('matching scopes use known native repository or notification identity', () => {
  assert.equal(repository(row(null, ['https://[', '/acme/docs/pull/2'])), 'acme/docs');
  assert.equal(repository(row(null, ['/orgs/acme/discussions/5'])), 'acme');
  assert.equal(repository(row(null, ['https://outside.example/acme/docs/pull/2'])), null);
  assert(matchesRows([row('Acme/Docs')], filter(url('repo:acme/docs'))));
  assert(matchesRows([row(null, ['/orgs/acme/discussions/5'])], filter(url('org:acme'))));
  assert(!matchesRows([row('Acme/Docs'), row('Acme/Core')], filter(url('repo:acme/docs'))));
  assert(!matchesRows([row(null)], filter(url('org:acme'))));
});
