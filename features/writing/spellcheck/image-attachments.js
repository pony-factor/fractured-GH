(() => {
  'use strict';

  // Image bytes stay in this tab until spellcheck is applied. Storage and the
  // ChatGPT bridge carry only the temporary Markdown references, never files.
  // A closed editor must not be kept alive solely by its staged files.
  // Weak keys preserve native undo for a live editor without retaining old pages.
  const pending = new WeakMap();

  function pendingFor(editor) {
    let entries = pending.get(editor);
    if (!entries) {
      entries = new Map();
      pending.set(editor, entries);
    }
    return entries;
  }
  const PREFIX = 'fractured-pending-image:';
  const RADIUS_PX = 64 * (96 / 72); // 64 pt at the browser's 96 CSS px/in
  const UPLOAD_TIMEOUT_MS = 45000;

  function tokenFor(id, alt) {
    return `![${alt}](${PREFIX}${id})`;
  }

  function altFor(file) {
    return file.name.replace(/\.[^.]+$/, '').replace(/[\\\[\]\r\n]/g, ' ').trim() || 'Image';
  }

  function uuid() {
    return globalThis.crypto?.randomUUID?.()
      || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function setValue(field, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(field, value); else field.value = value;
    field.dispatchEvent(new InputEvent('input', {
      bubbles: true, inputType: 'insertText', data: value,
    }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function roundedFile(file) {
    if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
    const bitmap = await createImageBitmap(file);
    let canvas;
    try {
      const { width, height } = bitmap;
      if (!width || !height || width * height > 40000000) {
        throw new Error('This image is too large to process safely.');
      }
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image processing is unavailable in this browser.');
      const radius = Math.min(RADIUS_PX, width / 2, height / 2);
      context.beginPath();
      context.moveTo(radius, 0);
      context.lineTo(width - radius, 0);
      context.quadraticCurveTo(width, 0, width, radius);
      context.lineTo(width, height - radius);
      context.quadraticCurveTo(width, height, width - radius, height);
      context.lineTo(radius, height);
      context.quadraticCurveTo(0, height, 0, height - radius);
      context.lineTo(0, radius);
      context.quadraticCurveTo(0, 0, radius, 0);
      context.closePath();
      context.clip();
      context.drawImage(bitmap, 0, 0);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Could not encode the rounded image.');
      if (blob.size > 10 * 1024 * 1024) {
        throw new Error('The rounded PNG exceeds GitHub\'s 10 MB image limit.');
      }
      const name = `${altFor(file).replace(/[^a-zA-Z0-9._-]/g, '-')}-rounded.png`;
      return new File([blob], name, { type: 'image/png' });
    } finally {
      bitmap.close?.();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  async function add(editor, file) {
    const processed = await roundedFile(file);
    if (!editor.isConnected) throw new Error('The draft editor was closed.');
    const id = uuid();
    const alt = altFor(file);
    const token = tokenFor(id, alt);
    const start = editor.selectionStart ?? editor.value.length;
    const end = editor.selectionEnd ?? start;
    const before = editor.value;
    setValue(editor, before.slice(0, start) + token + before.slice(end));
    editor.focus();
    editor.setSelectionRange?.(start + token.length, start + token.length);
    pendingFor(editor).set(id, { token, alt, file: processed, status: 'pending' });
    return token;
  }

  function markers(value) {
    return [...String(value).matchAll(/fractured-pending-image:[\w-]+/g)].map(m => m[0]);
  }

  function validate(original, result) {
    // Spellcheck is not allowed to silently remove or rewrite attachments.
    const before = markers(original).sort();
    const after = markers(result).sort();
    return before.length === after.length && before.every((value, i) => value === after[i]);
  }

  function beginNativeUpload(editor, file) {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const wrapper = editor.closest('file-attachment');
    const inputs = wrapper ? [...wrapper.querySelectorAll('input[type="file"]')]
      .filter(input => !input.disabled && input.closest('file-attachment') === wrapper) : [];
    if (inputs.length === 1) {
      // The classic editor exposes an attachment input belonging to this field.
      inputs[0].files = transfer.files;
      inputs[0].dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    // GitHub's newer Markdown editor accepts file drops on the textarea. Its
    // picker can be elsewhere in the form, or not exist until the button is
    // pressed. Don't route files through an unrelated input.
    editor.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, composed: true, dataTransfer: transfer,
    }));
  }

  function newAttachment(body, before, filename) {
    // GitHub can return Markdown or an HTML image with native dimensions.
    const regex = /!?\[([^\]\r\n]*)\]\((https:\/\/[^\s)]+)\)|<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
    const attachments = [];
    for (const match of body.matchAll(regex)) {
      let [, alt, url] = match;
      if (!url) {
        const attributes = match[0].slice(4, -1).matchAll(
          /([^\s=<>/'"]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
        );
        for (const attribute of attributes) {
          const name = attribute[1].toLowerCase();
          const value = attribute[2] ?? attribute[3] ?? attribute[4];
          if (name === 'src' && url === undefined) url = value;
          if (name === 'alt' && alt === undefined) alt = value;
        }
      }
      if (!url) continue;
      if (!before.includes(url) && (
        /^https:\/\/github\.com\/user-attachments\/assets\//.test(url)
        || /^https:\/\/user-images\.githubusercontent\.com\//.test(url)
        || /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:assets|files)\//.test(url)
      )) attachments.push({ markup: match[0], url, alt: alt?.trim() || '', index: match.index });
    }

    // GitHub's React editor uses the file's basename for the uploaded image.
    // Prefer that identity, so a concurrently inserted attachment is not moved.
    const base = filename.replace(/\.[^.]+$/, '');
    // GitHub can turn filename separators into spaces in HTML alt text.
    const normalize = name => name.replace(/[-.\s]+/g, '-');
    const named = attachments.filter(({ alt }) =>
      normalize(alt) === normalize(filename) || normalize(alt) === normalize(base));
    if (named.length) return named.length === 1 ? named[0] : null;

    // Older editors may return no alt or a generic "Image". Accept that only
    // when it is the sole addition at the exact place we started the upload.
    if (attachments.length !== 1) return null;
    const [attachment] = attachments;
    const { alt, index, markup } = attachment;
    if (!alt || /^image$/i.test(alt)) {
      if (index >= before.length && body.startsWith(before)
        && !body.slice(before.length, index).trim() && !body.slice(index + markup.length).trim()) {
        return attachment;
      }
    }
    return null;
  }

  function waitForUpload(editor, before, token, filename) {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      function check() {
        if (!editor.isConnected) return reject(new Error('Draft editor closed during upload.'));
        if (!editor.value.includes(token)) {
          return reject(new Error('The image placeholder was edited during upload.'));
        }
        const added = newAttachment(editor.value, before, filename);
        if (added) return resolve(added);
        if (Date.now() - started > UPLOAD_TIMEOUT_MS) {
          return reject(new Error('GitHub did not return an image attachment URL. The image remains pending.'));
        }
        setTimeout(check, 150);
      }
      check();
    });
  }

  async function finalize(editor) {
    let uploaded = 0;
    const entries = pending.get(editor);
    if (!entries) return uploaded;
    for (const [id, item] of entries) {
      if (!editor.value.includes(item.token)) continue;
      if (item.status === 'uploading') throw new Error('An image upload is already in progress.');
      item.status = 'uploading';
      try {
        const before = editor.value;
        editor.focus();
        editor.setSelectionRange?.(before.length, before.length);
        beginNativeUpload(editor, item.file);
        const { markup, url, index } = await waitForUpload(editor, before, item.token, item.file.name);
        const current = editor.value;
        if (!current.startsWith(markup, index) || !current.includes(item.token)) {
          throw new Error('The draft changed unexpectedly during image upload.');
        }
        // Remove GitHub's appended link and replace our *original* placeholder,
        // leaving one inline Markdown image at the author's chosen position.
        const from = current.slice(0, index);
        const after = current.slice(index + markup.length);
        // If the native editor only appended the upload with blank separators,
        // use the exact original body. Otherwise retain concurrent draft edits.
        const body = from.startsWith(before) && !from.slice(before.length).trim() && !after.trim()
          ? before : from + after;
        const finalText = body.replace(item.token, () => `![${item.alt}](${url})`);
        setValue(editor, finalText);
        entries.delete(id);
        uploaded += 1;
      } catch (error) {
        item.status = 'pending';
        throw error;
      }
    }
    return uploaded;
  }

  function snapshotPending(editor) {
    return [...(pending.get(editor) || [])]
      .filter(([, item]) => editor.value.includes(item.token))
      .map(([id, item]) => ({ id, item }));
  }

  function restorePending(editor, snapshot = []) {
    for (const { id, item } of snapshot) {
      if (editor.value.includes(item.token)) {
        pendingFor(editor).set(id, { ...item, status: 'pending' });
      }
    }
  }

  function hasUnresolved(editor) {
    return markers(editor.value).length > 0;
  }

  function preventUnresolvedSubmission(event, editor) {
    if (!hasUnresolved(editor)) return;
    event.preventDefault();
    event.stopImmediatePropagation?.();
    alert('Images are still pending. Apply Spellcheck Only and complete the GitHub upload before submitting.');
  }

  globalThis.fracturedSpellcheckImages = {
    add, finalize, validate, snapshotPending, restorePending, hasUnresolved, preventUnresolvedSubmission,
  };
})();
