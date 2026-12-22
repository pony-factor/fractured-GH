const test = require('node:test');
const assert = require('node:assert/strict');
const { refresh } = require('../features/pull-requests/ready-to-merge-label.js');

function fixture({ description = 'All requirements are met - merge the pull request.', excluded = false, recommended = false, original = 'Ready to merge' } = {}) {
  const node = { nodeType: 3, nodeValue: ' ' + original + ' ', isConnected: true };
  const parent = { textContent: description, parentElement: null, matches: () => false };
  const heading = {
    get textContent() { return node.nodeValue; },
    parentElement: parent,
    childNodes: [node],
    closest: selector => selector.startsWith('button') ? excluded : recommended,
  };
  node.parentElement = heading;
  const document = { querySelectorAll: () => [heading] };
  return { node, parent, document, replacements: new Map() };
}

const path = '/owner/repo/pull/59';

test('changes only the ready status and updates or restores it live', () => {
  const f = fixture();
  refresh(f.document, path, 'Ready to flip', f.replacements);
  assert.equal(f.node.nodeValue, ' Ready to flip ');
  refresh(f.document, path, 'Ready to fly $&', f.replacements);
  assert.equal(f.node.nodeValue, ' Ready to fly $& ');
  refresh(f.document, path, '', f.replacements);
  assert.equal(f.node.nodeValue, ' Ready to merge ');
  assert.equal(f.replacements.size, 0);
});

test('leaves comments, other routes, and other statuses alone', () => {
  for (const [f, route] of [[fixture({ excluded: true }), path],
    [fixture({ description: 'Checks failed' }), path], [fixture(), path + '/files']]) {
    refresh(f.document, route, 'Ready to flip', f.replacements);
    assert.equal(f.node.nodeValue, ' Ready to merge ');
  }
});

test('restores stale overrides when readiness disappears and preserves host updates', () => {
  const f = fixture();
  refresh(f.document, path, 'Ready to flip', f.replacements);
  f.parent.textContent = 'Checks failed';
  refresh(f.document, path, 'Ready to flip', f.replacements);
  assert.equal(f.node.nodeValue, ' Ready to merge ');
  f.parent.textContent = 'All requirements are met - merge the pull request.';
  refresh(f.document, path, 'Ready to flip', f.replacements);
  f.node.nodeValue = 'Merge blocked';
  refresh(f.document, path, '', f.replacements);
  assert.equal(f.node.nodeValue, 'Merge blocked');
});

test('customizes Able to merge and blank restores the exact native text', () => {
  const f = fixture({ original: 'Able to merge', recommended: true, description: 'Some non-required checks are failing' });
  refresh(f.document, path, 'Ready to flip', f.replacements);
  assert.equal(f.node.nodeValue, ' Ready to flip ');
  refresh(f.document, path, '', f.replacements);
  assert.equal(f.node.nodeValue, ' Able to merge ');
});
