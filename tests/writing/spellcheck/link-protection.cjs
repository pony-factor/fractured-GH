const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../../features/writing/spellcheck/link-protection.js'), 'utf8',
);

function links() {
  const context = {};
  vm.runInNewContext(source, context);
  return context.fracturedSpellcheckLinks;
}

test('preserves Markdown links, URL parameters, fragments, and nested URL parentheses', () => {
  const api = links();
  const original = {
    title: 'teh title',
    body: 'teh [GitHub](https://github.com/pony-factor/fractured-GH/pull/54) and '
      + '[Wiki](https://example.com/a_(b)) and https://example.com/?a=1&b=2#section. teh',
  };
  const protectedDraft = api.protect(original);
  assert.equal(protectedDraft.entries.length, 5);
  assert.doesNotMatch(protectedDraft.masked.body, /https?:\/\//);
  const result = api.restore(protectedDraft, {
    title: 'the title',
    body: protectedDraft.masked.body.replaceAll('teh', 'the'),
  });
  assert.equal(result.title, 'the title');
  assert.equal(result.body, original.body.replaceAll('teh', 'the'));
  assert.equal(api.sameLinks(original, result), true);
});

test('protects escaped Markdown links, image links, autolinks, and references', () => {
  const api = links();
  const original = {
    title: '',
    body: '[Example]\\(https://example.com/escaped\\) '
      + '\\[Escaped\\]\\(https://example.org/path\\)\n'
      + '![image](https://example.org/image.png) <https://docs.github.com/en/rest>\n'
      + '[Example][reference]\n[reference]: https://example.com/ref "title"',
  };
  const protectedDraft = api.protect(original);
  assert.equal(protectedDraft.entries.length, 9);
  const result = api.restore(protectedDraft, protectedDraft.masked);
  assert.equal(result.body, original.body);
});

test('protects repeated identical URLs independently and keeps surrounding prose editable', () => {
  const api = links();
  const original = { title: '', body: 'teh [one](https://x.com) [two](https://x.com) https://x.com teh' };
  const masked = api.protect(original);
  assert.equal(masked.entries.length, 5);
  const result = api.restore(masked, {
    title: '', body: masked.masked.body.replaceAll('teh', 'the'),
  });
  assert.equal(result.body, 'the [one](https://x.com) [two](https://x.com) https://x.com the');
});

test('refuses missing, duplicated, reordered, relocated, and changed tokens', () => {
  const api = links();
  const masked = api.protect({
    title: '[title](https://title.example)',
    body: '[one](https://one.example) [two](https://two.example)',
  });
  const [titleOpen, titleClose, oneOpen, oneClose, twoOpen, twoClose] = masked.entries.map(entry => entry.token);
  const { title, body } = masked.masked;
  const failures = [
    { title, body: body.replace(oneOpen, '') },
    { title, body: body.replace(oneOpen, oneOpen + oneOpen) },
    { title, body: twoOpen + twoClose + oneOpen + oneClose },
    { title: '', body: titleOpen + titleClose + body },
    { title, body: body.replace(oneOpen, 'FRACTUREDLINKTOKEN99END') },
  ];
  for (const result of failures) {
    assert.throws(() => api.restore(masked, result), /protected Markdown link/);
  }
});

test('refuses an added or rewritten URL even if all original markers survive', () => {
  const api = links();
  const original = { title: '', body: 'See https://example.com/test' };
  const masked = api.protect(original);
  assert.throws(() => api.restore(masked, {
    title: '', body: masked.masked.body + ' https://other.example/path',
  }), /introduced or changed/);
  assert.equal(api.sameLinks(original, {
    title: '', body: 'See https://other.example/test',
  }), false);
  assert.equal(api.sameLinks(original, {
    title: '', body: 'See https://example.com/test https://extra.example',
  }), false);
});

test('keeps text-only drafts editable and rejects injected links on GitHub', () => {
  const api = links();
  const original = { title: 'teh title', body: 'teh description' };
  assert.deepEqual(JSON.parse(JSON.stringify(api.protect(original).masked)), original);
  assert.deepEqual(JSON.parse(JSON.stringify(api.restore(api.protect(original), {
    title: 'the title', body: 'the description',
  }))), { title: 'the title', body: 'the description' });
  assert.equal(api.sameLinks(original, {
    title: 'the title', body: 'the [description](https://example.com)',
  }), false);
});

test('joins phrases with em dashes in the title and body even when spellcheck leaves the markers alone', () => {
  const api = links();
  const original = {
    title: 'Teh first part -- the second part',
    body: 'See https://example.com/issue, -- it is actually done -- putting it here -- https://example.com/next',
  };
  const draft = api.protect(original);
  const result = api.restore(draft, { ...draft.masked, title: draft.masked.title.replace('Teh', 'The') });
  assert.equal(result.title, 'The first part—the second part');
  assert.equal(result.body, 'See https://example.com/issue, — it is actually done—putting it here — https://example.com/next');
});

test('preserves dash syntax in code, URLs, escaped text, and Markdown separators', () => {
  const api = links();
  const body = [
    '`git checkout -- file` and --force and two--part',
    'https://example.com/a--b',
    '```sh\ngit checkout -- file\n```',
    '    git checkout -- file',
    'A \\-- B',
    'Before\n---\nAfter',
    '| First | Second |\n| -- | -- |',
  ].join('\n\n');
  const draft = api.protect({ body });
  assert.equal(api.restore(draft, draft.masked).body, body);
});

test('preserves complete native GitHub HTML images outside the image importer', () => {
  const api = links();
  const image = '<img width="690" height="326" alt="Screenshot > draft"\n'
    + ' src="https://github.com/user-attachments/assets/eba74fc1-2db0-4c9a-bce2-61ff3afba008" />';
  const original = { title: '', body: 'teh screenshot:\n' + image + '\nmore teh words' };
  const masked = api.protect(original);
  assert.equal(masked.entries.length, 1, 'the entire tag is one protected unit');
  assert.equal(masked.entries[0].literal, image);
  assert.doesNotMatch(masked.masked.body, /<img|github\.com|Screenshot/);
  const result = api.restore(masked, {
    title: '',
    body: masked.masked.body.replaceAll('teh', 'the'),
  });
  assert.equal(result.body, original.body.replaceAll('teh', 'the'));
  assert.equal(api.sameLinks(original, result), true);
});

test('preserves single-quoted and uppercase image tags alongside Markdown images', () => {
  const api = links();
  const original = {
    title: '',
    body: "<IMG ALT='A > B' SRC='https://github.com/user-attachments/assets/native'>"
      + '\n![other](https://example.com/other.png)\n'
      + '<img data-alt="a \'quoted\' name" src="https://example.com/two.png"/>',
  };
  const masked = api.protect(original);
  assert.equal(masked.entries.length, 3);
  assert.doesNotMatch(masked.masked.body, /<img|<IMG|https?:\/\//);
  assert.equal(api.restore(masked, masked.masked).body, original.body);
});

test('rejects changes to native image tags, including rewrapped src and alt text', () => {
  const api = links();
  const image = '<img alt="Screenshot" src="https://github.com/user-attachments/assets/abc" />';
  const original = { title: '', body: 'Image:\n' + image };
  const masked = api.protect(original);
  const token = masked.entries[0].token;
  assert.equal(api.sameLinks(original, { title: '', body: original.body.replace('Screenshot', 'Screen shot') }), false);
  assert.equal(api.sameLinks(original, { title: '', body: original.body.replace('abc', 'def') }), false);
  assert.equal(api.sameLinks(original, { title: '', body: original.body + '\n' + image }), false);
  assert.throws(() => api.restore(masked, {
    title: '', body: masked.masked.body.replace(token, '[' + token + '](' + token + ')'),
  }), /protected Markdown link/);
  assert.throws(() => api.restore(masked, {
    title: '', body: masked.masked.body + '\n' + image,
  }), /introduced or changed/);
});

test('does not mistake similarly named HTML elements for image tags', () => {
  const api = links();
  const original = { title: '', body: '<image alt="a"> <imgur src="x"> <img missing closing' };
  assert.equal(api.protect(original).entries.length, 0);
});

test('preserves scheme-less raw GitHub URLs exactly as supplied', () => {
  const api = links();
  const original = { title: 'Raw github.com/pony-factor/fractured-GH', body:
    'Use github.com/pony-factor/fractured-GH/pull/66, www.github.com/org/repo and '
    + 'https://github.com/user-attachments/assets/a-b-c raw. Fix teh typo.' };
  const masked = api.protect(original);
  assert.equal(masked.entries.length, 4);
  assert.doesNotMatch(masked.masked.body, /github\.com|https?:\/\//);
  const result = api.restore(masked, {
    title: masked.masked.title,
    body: masked.masked.body.replace('teh typo', 'the typo'),
  });
  assert.equal(result.title, original.title);
  assert.equal(result.body, original.body.replace('teh typo', 'the typo'));
});

test('rejects changing bare links into bracketed, bold, or inline-code links', () => {
  const api = links();
  for (const url of ['https://github.com/pony-factor/fractured-GH', 'github.com/pony-factor/fractured-GH']) {
    const original = { title: '', body: 'Read ' + url + ' for context.' };
    const protectedDraft = api.protect(original);
    const token = protectedDraft.entries[0].token;
    for (const wrapper of [`[${token}]`, `\`${token}\``, `**${token}**`, `<${token}>`]) {
      const body = protectedDraft.masked.body.replace(token, wrapper);
      assert.throws(() => api.restore(protectedDraft, { title: '', body }),
        /introduced or changed|protected Markdown link/);
    }
  }
});

test('keeps original link enclosure unchanged when already authored that way', () => {
  const api = links();
  const original = { title: '', body: 'Here is [github.com/pony-factor/fractured-GH] and `https://github.com/foo`.' };
  const protectedDraft = api.protect(original);
  assert.equal(protectedDraft.entries.length, 2);
  assert.equal(api.restore(protectedDraft, protectedDraft.masked).body, original.body);
  assert.equal(api.sameLinks(original, original), true);
  assert.equal(api.sameLinks(original, { title: '', body: original.body.replace('[github.com/pony-factor/fractured-GH]', 'github.com/pony-factor/fractured-GH') }), false);
});


test('restores active Markdown when the model escapes protected delimiters and links', () => {
  const api = links();
  const original = { title: '', body: '_teh note_ [source](https://example.com/a_(b))' };
  const masked = api.protect(original);
  const response = masked.masked.body.replaceAll('teh', 'the')
    .replace(/FRACTUREDLINKTOKEN\d+END/g, token => '\\' + token);
  assert.equal(api.restore(masked, { title: '', body: response }).body,
    '_the note_ [source](https://example.com/a_(b))');
});

test('preserves intentional escapes and code while correcting surrounding prose', () => {
  const api = links();
  const original = { title: '', body: '\\_literal\\_ `a_b ^`\n```js\nconst teh = "^";\n```\nteh note' };
  const masked = api.protect(original);
  assert.equal(api.restore(masked, { title: '', body: masked.masked.body.replaceAll('teh', 'the') }).body,
    original.body.replace(/teh note$/, 'the note'));
  assert.throws(() => api.restore(api.protect({ body: 'a sentence.' }),
    { title: '', body: 'a sentence\\.' }), /Markdown escaping/);
});

test('converts single-caret reference and note pairs to numbered Markdown footnotes', () => {
  const api = links();
  const original = { title: '', body: '😀 A claim ^ and another ^.\n\n^teh first note\n^ teh second note' };
  const masked = api.protect(original);
  const result = api.restore(masked, { title: '', body: masked.masked.body.replaceAll('teh', 'the') });
  assert.equal(result.body, '😀 A claim [^1] and another [^2].\n\n[^1]: the first note\n[^2]: the second note');
  assert.equal(api.sameLinks(original, result), true);
});

test('keeps existing footnotes and their editable text while avoiding label collisions', () => {
  const api = links();
  const original = { title: '', body: 'Existing [^1]. New ^\n\n[^1]: teh existing note\n^teh new [source](https://example.com)' };
  const masked = api.protect(original);
  const result = api.restore(masked, { title: '', body: masked.masked.body.replaceAll('teh', 'the') });
  assert.equal(result.body, 'Existing [^1]. New [^2]\n\n[^1]: the existing note\n[^2]: the new [source](https://example.com)');
  assert.equal(api.sameLinks(original, result), true);
});

test('leaves unmatched, repeated, escaped and code carets alone', () => {
  const api = links();
  for (const body of ['A claim ^', 'A claim ^^\n\n^^note', 'x^2\n^note',
    '`claim ^`\n\n^note', 'A claim \\^\n\n^note', 'A ^ and B ^\n\n^only one note',
    '[label ^](https://example.com/^)\n\n^note']) {
    const masked = api.protect({ body });
    assert.equal(api.restore(masked, masked.masked).body, body);
  }
});


test('does not strip an authored backslash restored next to another syntax token', () => {
  const api = links();
  const body = String.raw`A \\_literal underscore and $& [source](https://example.com/$&)`;
  const masked = api.protect({ body });
  assert.equal(api.restore(masked, masked.masked).body, body);
});


test('exposes only bare GitHub discussion URLs and permits plugin-selected Markdown labels', () => {
  const api = links();
  const discussion = 'https://github.com/orgs/community/discussions/193037';
  const comment = discussion + '#discussioncomment-20127462';
  const repoDiscussion = 'https://github.com/pony-factor/fractured-GH/discussions/42';
  const ordinary = 'https://github.com/pony-factor/fractured-GH/pull/66';
  const original = { title: '', body: discussion + ' ' + comment + ' ' + repoDiscussion + ' ' + ordinary };
  const draft = api.protect(original);
  assert.equal(draft.entries.length, 1);
  assert.equal(draft.entries[0].literal, ordinary);
  const body = draft.masked.body.replace(discussion + ' ', '[community/discussion#193037](' + discussion + ') ')
    .replace(comment, '[community/discussion#193037 (comment)](' + comment + ')')
    .replace(repoDiscussion, '[Plugin-selected label](' + repoDiscussion + ')');
  const result = api.restore(draft, { title: '', body });
  assert.equal(result.body, body.replace(draft.entries[0].token, ordinary));
  assert.equal(api.sameLinks(original, result), true);
  assert.equal(api.restore(draft, draft.masked).body, original.body);
});

test('rejects missing, changed, added, reordered, or relocated discussion destinations', () => {
  const api = links();
  const a = 'https://github.com/orgs/community/discussions/193037';
  const b = a + '#discussioncomment-20127462';
  const draft = api.protect({ title: '', body: a + ' ' + b });
  for (const body of [
    a, b + ' ' + a, a + ' ' + b + ' ' + a,
    a + ' [comment](' + b.replace('20127462', '20127463') + ')',
    a + ' ![comment](' + b + ')',
    a + ' **[comment](' + b + ')**',
    a + ' <' + b + '>',
    a + ' [comment](https://example.com)',
  ]) {
    assert.throws(() => api.restore(draft, { title: '', body }), /introduced or changed/);
  }
  assert.throws(() => api.restore(draft, { title: a, body: b }), /introduced or changed/);
});

test('keeps already-authored discussion Markdown, code, and noncanonical URLs protected', () => {
  const api = links();
  const url = 'https://github.com/orgs/community/discussions/193037';
  const body = '[Existing label](' + url + ') ' + '<' + url + '> ' + '`' + url + '`'
    + ' [image](' + url + ') ' + url + '?foo=bar https://example.com/orgs/community/discussions/193037';
  const draft = api.protect({ body });
  assert.doesNotMatch(draft.masked.body, /https?:\/\//);
  assert.equal(api.restore(draft, draft.masked).body, body);
  assert.equal(api.sameLinks({ body }, { body: body.replace('Existing label', 'New label') }), true);
});

test('keeps em dashes separated from exposed discussion links', () => {
  const api = links();
  const url = 'https://github.com/orgs/community/discussions/193037';
  const draft = api.protect({ body: url + ', -- see also -- ' + url });
  assert.equal(api.restore(draft, draft.masked).body, url + ', — see also — ' + url);
});

test('corrects visible labels in inline and full-reference links while retaining their targets verbatim', () => {
  const api = links();
  const body = '[teh guide](https://example.com/a_(b)?q=teh#p "teh title") and '
    + '[teh ref][teh-id] and [**teh** `tehCode`](../teh.md)\n'
    + '[teh-id]: https://example.com/teh\n'
    + '[teh collapsed][] ![teh image](https://example.com/teh.png)';
  const draft = api.protect({ title: '[teh title](https://example.com/title)', body });
  assert.match(draft.masked.body, /teh guide/);
  assert.doesNotMatch(draft.masked.body, /https?:\/\/|teh-id|tehCode|teh collapsed|teh image/);
  const result = api.restore(draft, {
    title: draft.masked.title.replace('teh', 'the'),
    body: draft.masked.body.replaceAll('teh', 'the'),
  });
  assert.equal(result.title, '[the title](https://example.com/title)');
  assert.equal(result.body, body.replace('[teh guide]', '[the guide]')
    .replace('[teh ref]', '[the ref]').replace('**teh**', '**the**'));
  assert.equal(api.sameLinks({ body }, { body: result.body }), true);
});

test('allows label corrections but rejects changed destinations, reference IDs, label markup and added links', () => {
  const api = links();
  const body = '[teh guide](https://example.com/teh) [teh ref][ref]\n[ref]: https://example.com/ref';
  const draft = api.protect({ body });
  for (const replacement of ['[new](https://evil.example)', '`teh guide`', '<b>teh guide</b>', '']) {
    assert.throws(() => api.restore(draft, { body: draft.masked.body.replace('teh guide', replacement) }),
      /introduced or changed/);
  }
  for (const changed of [
    body.replace('/teh)', '/the)'),
    body.replace('[teh ref][ref]', '[the ref][other]'),
    body + ' [new](https://example.com/new)',
    body.replace('[teh guide]', '![teh guide]'),
  ]) assert.equal(api.sameLinks({ body }, { body: changed }), false);
});

test('preserves literal URLs and code inside editable labels and keeps escaped link syntax unchanged', () => {
  const api = links();
  const body = '[teh https://example.com/teh and `teh`](https://example.com/target) '
    + '\\[teh label\\]\\(https://example.com/teh\\)';
  const draft = api.protect({ body });
  assert.doesNotMatch(draft.masked.body, /https?:\/\//);
  assert.equal(api.restore(draft, { body: draft.masked.body.replaceAll('teh', 'the') }).body,
    body.replace('[teh https', '[the https').replace('\\[teh label', '\\[the label'));
});
