const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.join(__dirname, '../../../features/writing/spellcheck/image-attachments.js'), 'utf8',
);

function setup({
  uploadMarkup = '![Screenshot-rounded](https://github.com/user-attachments/assets/uploaded-once)',
  classic = true,
  failFast = false,
} = {}) {
  const drawing = [];
  const alerts = [];
  let uploadCount = 0;
  const dropEvents = [];
  let id = 0;
  let time = 0;

  class MockEvent {
    constructor(type, options) { this.type = type; Object.assign(this, options); }
  }
  class MockTextarea {
    constructor() {
      this._value = 'An example draft.\n';
      this.selectionStart = this._value.length;
      this.selectionEnd = this.selectionStart;
      this.isConnected = true;
      this.parentElement = {};
    }
    get value() { return this._value; }
    set value(next) { this._value = next; }
    focus() {}
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    }
    dispatchEvent(event) {
      if (event.type !== 'drop') return;
      dropEvents.push(event);
      uploadCount += 1;
      this.value += '\n' + (typeof uploadMarkup === 'function' ? uploadMarkup(uploadCount) : uploadMarkup);
    }
    closest(selector) { return selector === 'file-attachment' ? (classic ? wrapper : null) : form; }
  }
  class MockFile {
    constructor(bits, name, options) {
      this.name = name;
      this.type = options.type;
      this.size = bits.reduce((size, bit) => size + (bit.size || 0), 0);
    }
  }
  class MockDataTransfer {
    constructor() {
      this.files = [];
      this.items = { add: (file) => { this.files.push(file); } };
    }
  }

  const editor = new MockTextarea();
  const nativeInput = {
    classList: { contains: () => false },
    accept: 'image/*',
    files: [],
    closest: () => wrapper,
    dispatchEvent() {
      uploadCount += 1;
      editor.value += '\n' + uploadMarkup;
    },
  };
  const wrapper = { querySelectorAll: () => [nativeInput] };
  const form = { querySelectorAll: () => [nativeInput] };
  const context = {
    beginPath() {},
    moveTo(...args) { drawing.push(['moveTo', ...args]); },
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    clip() { drawing.push(['clip']); },
    drawImage() { drawing.push(['drawImage']); },
  };
  const canvas = {
    getContext: () => context,
    toBlob: callback => callback({ size: 1024 }),
  };
  const sandbox = {
    HTMLTextAreaElement: MockTextarea,
    File: MockFile,
    DataTransfer: MockDataTransfer,
    Event: MockEvent,
    DragEvent: MockEvent,
    InputEvent: MockEvent,
    setTimeout,
    Date: failFast ? { now: () => (time += 45001) } : Date,
    createImageBitmap: async () => ({ width: 400, height: 200, close() {} }),
    crypto: { randomUUID: () => `test-${++id}` },
    document: { createElement: () => canvas },
    alert: message => alerts.push(message),
  };

  vm.runInNewContext(source, sandbox);
  return {
    api: sandbox.fracturedSpellcheckImages,
    editor, nativeInput, drawing, alerts, canvas, dropEvents,
    get uploadCount() { return uploadCount; },
  };
}

test('stages rounded PNG with a 64 pt radius and does not upload during drafting', async () => {
  const app = setup();
  const token = await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  assert.match(token, /^!\[Screenshot\]\(fractured-pending-image:test-1\)$/);
  assert.match(app.editor.value, /fractured-pending-image:test-1/);
  assert.equal(app.uploadCount, 0);
  assert.ok(app.drawing.some(step => step[0] === 'clip'));
  assert.ok(app.drawing.some(step => step[0] === 'drawImage'));
  assert.ok(Math.abs(app.drawing.find(step => step[0] === 'moveTo')[1] - 64 * 96 / 72) < 0.01);
});

test('preserves image placeholders through spellcheck, including their multiplicity', async () => {
  const app = setup();
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  const before = app.editor.value;
  assert.equal(app.api.validate(before, before.replace('example', 'example!')), true);
  assert.equal(app.api.validate(before, before.replace('fractured-pending-image:', 'broken-image:')), false);
  assert.equal(app.api.validate(before, before + ' fractured-pending-image:unknown'), false);
});

test('uploads only after spellcheck and leaves exactly one final inline URL', async () => {
  const app = setup();
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  assert.equal(app.api.hasUnresolved(app.editor), true);
  assert.equal(await app.api.finalize(app.editor), 1);
  assert.equal(app.uploadCount, 1);
  assert.equal(app.api.hasUnresolved(app.editor), false);
  assert.ok(app.editor.value.includes('![Screenshot](https://github.com/user-attachments/assets/uploaded-once)'));
  assert.equal(app.editor.value.match(/https:\/\/github.com\/user-attachments\/assets\/uploaded-once/g).length, 1);
  assert.equal(await app.api.finalize(app.editor), 0);
  assert.equal(app.uploadCount, 1, 'never upload the same attachment twice');
  assert.equal(app.nativeInput.files[0].type, 'image/png');
  assert.match(app.nativeInput.files[0].name, /-rounded\.png$/);
});

test('drops a rounded PNG in the React editor without targeting a neighboring picker', async () => {
  const app = setup({ classic: false });
  app.editor.value = 'Before. After.';
  app.editor.setSelectionRange(7, 7);
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  assert.equal(await app.api.finalize(app.editor), 1);
  assert.equal(app.uploadCount, 1);
  assert.equal(app.nativeInput.files.length, 0);
  const [drop] = app.dropEvents;
  assert.equal(drop.bubbles, true);
  assert.equal(drop.cancelable, true);
  assert.equal(drop.composed, true);
  assert.equal(drop.dataTransfer.files[0].type, 'image/png');
  assert.equal(app.editor.value,
    'Before.![Screenshot](https://github.com/user-attachments/assets/uploaded-once) After.');
});

test('places repeated screenshots at their own markers when GitHub changes timestamp separators', async () => {
  const url = id => 'https://github.com/user-attachments/assets/' + id;
  const app = setup({
    classic: false,
    uploadMarkup: id => `<img width="1565" alt="Screenshot-2026-12-20-at-5 06 49-AM-rounded" src="${url(id)}" />`,
  });
  const file = { name: 'Screenshot 2026-12-20 at 5.06.49 AM.png', type: 'image/png' };
  app.editor.value = 'First\n\nMiddle\n\nLast';
  for (const word of ['Last', 'Middle']) {
    const position = app.editor.value.indexOf(word);
    app.editor.setSelectionRange(position, position);
    await app.api.add(app.editor, file);
  }
  assert.equal(await app.api.finalize(app.editor), 2);
  const image = id => `![Screenshot 2026-12-20 at 5.06.49 AM](${url(id)})`;
  assert.equal(app.editor.value, `First\n\n${image(2)}Middle\n\n${image(1)}Last`);
  assert.equal(app.api.hasUnresolved(app.editor), false);
});

test('keeps a concurrent attachment and replaces only the rounded file’s placeholder', async () => {
  const other = '<img alt="unrelated" src="https://github.com/user-attachments/assets/other">';
  const uploaded = '<img alt="Screenshot-rounded" src="https://github.com/user-attachments/assets/ours">';
  const app = setup({ classic: false, uploadMarkup: other + '\n' + uploaded });
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  assert.equal(await app.api.finalize(app.editor), 1);
  assert.ok(app.editor.value.includes(other));
  assert.ok(app.editor.value.includes('![Screenshot](https://github.com/user-attachments/assets/ours)'));
  assert.doesNotMatch(app.editor.value, /alt="Screenshot-rounded"/);
});

test('does not replace the placeholder from a link with an unmatched filename', async () => {
  const other = '![unrelated](https://github.com/user-attachments/assets/other)';
  const app = setup({ classic: false, uploadMarkup: other, failFast: true });
  const token = await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  await assert.rejects(app.api.finalize(app.editor), /image remains pending/);
  assert.ok(app.editor.value.includes(other));
  assert.ok(app.editor.value.includes(token));
  assert.equal(app.api.snapshotPending(app.editor).length, 1);
});

test('accepts one generic GitHub image added at the expected position', async () => {
  const app = setup({ classic: false, uploadMarkup: '![Image](https://github.com/user-attachments/assets/ours)' });
  await app.api.add(app.editor, { name: 'Before-$&.jpg', type: 'image/jpeg' });
  assert.equal(await app.api.finalize(app.editor), 1);
  assert.match(app.editor.value, /Before-\$&.*assets\/ours/);
  assert.equal(app.api.hasUnresolved(app.editor), false);
});

for (const uploadMarkup of [
  '<img width="1862" height="1033" alt="Screenshot-rounded" src="https://github.com/user-attachments/assets/uploaded-once" />',
  "<IMG title='Screenshot > rounded' alt='Screenshot-rounded' SRC='https://github.com/user-attachments/assets/uploaded-once'>",
  '<img src=https://github.com/user-attachments/assets/uploaded-once width=1862>',
]) {
  test(`finalizes native HTML upload: ${uploadMarkup}`, async () => {
    const app = setup({ uploadMarkup });
    const existing = '<img src="https://github.com/user-attachments/assets/existing" width="20" />\n';
    app.editor.value = existing + 'Before. After.';
    app.editor.setSelectionRange(existing.length + 7, existing.length + 7);
    await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });

    assert.equal(await app.api.finalize(app.editor), 1);
    assert.equal(app.editor.value, existing + 'Before.![Screenshot](https://github.com/user-attachments/assets/uploaded-once) After.');
    assert.equal(app.api.hasUnresolved(app.editor), false);
    assert.equal(await app.api.finalize(app.editor), 0);
    assert.equal(app.uploadCount, 1);
  });
}

test('prevents submitting a draft with pending image placeholders', async () => {
  const app = setup();
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  const calls = [];
  app.api.preventUnresolvedSubmission({
    preventDefault() { calls.push('prevent'); },
    stopImmediatePropagation() { calls.push('stop'); },
  }, app.editor);
  assert.deepEqual(calls, ['prevent', 'stop']);
  assert.equal(app.alerts.length, 1);
});

test('a removed placeholder is not uploaded or appended to the final draft', async () => {
  const app = setup();
  const token = await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  app.editor.value = app.editor.value.replace(token, '');
  assert.equal(await app.api.finalize(app.editor), 0);
  assert.equal(app.uploadCount, 0);
});

test('undo can re-stage rounded files after spellcheck finalized their URLs', async () => {
  const app = setup();
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  const original = app.editor.value;
  const staged = app.api.snapshotPending(app.editor);
  assert.equal(staged.length, 1);

  assert.equal(await app.api.finalize(app.editor), 1);
  assert.equal(app.api.snapshotPending(app.editor).length, 0);

  app.editor.value = original;
  app.api.restorePending(app.editor, staged);
  assert.equal(app.api.snapshotPending(app.editor).length, 1);
  assert.equal(await app.api.finalize(app.editor), 1, 'restored files can be uploaded again');
  assert.equal(app.uploadCount, 2);
  assert.equal(app.api.hasUnresolved(app.editor), false);
});

test('releases the canvas backing store after encoding', async () => {
  const app = setup();
  await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  assert.equal(app.canvas.width, 0);
  assert.equal(app.canvas.height, 0);
});

test('staged files belong only to their own editor and remain available for native undo', async () => {
  const app = setup();
  const token = await app.api.add(app.editor, { name: 'Screenshot.jpg', type: 'image/jpeg' });
  const original = app.editor.value;
  const other = new app.editor.constructor();
  other.value = original;
  assert.equal(app.api.snapshotPending(other).length, 0);
  assert.equal(await app.api.finalize(other), 0);
  app.editor.value = original.replace(token, '');
  assert.equal(app.api.snapshotPending(app.editor).length, 0);
  app.editor.value = original;
  assert.equal(app.api.snapshotPending(app.editor).length, 1);
  assert.equal(await app.api.finalize(app.editor), 1);
});
