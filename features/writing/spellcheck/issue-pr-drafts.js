(() => {
  'use strict';

  const JOB_KEY = 'fracturedSpellcheckJobV1';
  const BUTTON_CLASS = 'fractured-spellcheck-enhancer';
  const BUTTON_BOUND = 'data-fractured-spellcheck-bound';
  const SIDEBAR_ID = 'fractured-spellcheck-sidebar';
  const STYLE_ID = 'fractured-spellcheck-styles';
  const WRAP_KEY = 'spellcheckWrapDiffLines';
  const EDITOR_SCOPE = 'form, dialog, [role="dialog"]';
  const COMMIT_DIALOG = 'dialog, [role="dialog"]';
  const COMMIT_ACTION = /^(commit|propose) changes$/i;
  let wrapDiffLines = true;
  let sidebarUrl = null;
  let sidebarFields = null;
  let pendingSuggestion = null;

  const TITLE_SELECTORS = [
    'input[name="issue[title]"]',
    'input[name="pull_request[title]"]',
    'input[aria-label="Issue title"]',
    'input[aria-label="Pull request title"]',
    'input[placeholder="Title"]',
  ];

  const BODY_SELECTORS = [
    'textarea[name="issue[body]"]',
    'textarea[name="pull_request[body]"]',
    'textarea[aria-label="Add a description"]',
    'textarea[aria-label*="body" i]',
    'textarea[placeholder*="description" i]',
    'textarea[data-testid*="body" i]',
  ];

  const COMMENT_SELECTORS = [
    'textarea[name="comment[body]"]',
    'textarea[name="pull_request_review[body]"]',
    'textarea[name="review[body]"]',
    'textarea[id="new_comment_field"]',
    'textarea[aria-label*="comment" i]',
    'textarea[placeholder*="comment" i]',
    'textarea[aria-label*="reply" i]',
    'textarea[placeholder*="reply" i]',
    'textarea[name="body"]',
  ];

  let activeJob = null;
  let activeFields = null;
  let scanQueued = false;

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      /* Keep the native submit at the right edge even in narrow button-only footers. */
      .fractured-spellcheck-submit-row {
        align-items: center;
        display: flex;
        flex-wrap: nowrap;
        gap: 8px;
        justify-content: flex-end;
      }
      .fractured-spellcheck-submit-row > .fractured-spellcheck-actions,
      .fractured-spellcheck-submit-row > button,
      .fractured-spellcheck-submit-row > input[type="submit"] {
        flex-shrink: 0;
      }
      .fractured-spellcheck-submit-row > .fractured-spellcheck-actions {
        margin-inline-end: 0;
      }
      /* Do not rearrange footers that contain non-button GitHub content. */
      .fractured-spellcheck-actions--stacked {
        display: flex;
        width: max-content;
        margin-inline-start: auto;
        margin-block-end: 8px;
      }
      .fractured-spellcheck-actions {
        align-items: center;
        display: inline-flex;
        gap: 8px;
        margin-inline-end: 8px;
        vertical-align: middle;
      }
      /* Restore the split button's outer corners when the toolbar precedes its first item. */
      .BtnGroup > .fractured-spellcheck-actions:first-child + .BtnGroup-item {
        border-top-left-radius: var(--borderRadius-medium, 6px);
        border-bottom-left-radius: var(--borderRadius-medium, 6px);
      }
      .d-flex:has(> .js-collab-option + div > .BtnGroup > .fractured-spellcheck-actions:first-child) {
        column-gap: 8px;
      }
      .${BUTTON_CLASS}, .fractured-rounded-image-button {
        align-items: center;
        background: transparent;
        border: 1px solid var(--borderColor-default, #d0d7de);
        border-radius: 6px;
        color: var(--fgColor-muted, #59636e);
        cursor: pointer;
        display: inline-flex;
        font-size: 14px;
        height: 32px;
        justify-content: center;
        margin: 0;
        min-width: 32px;
        padding: 0 7px;
        vertical-align: middle;
      }
      .${BUTTON_CLASS}:hover, .fractured-rounded-image-button:hover {
        background: var(--button-default-bgColor-hover, #f3f4f6);
        color: var(--fgColor-default, #1f2328);
      }
      .${BUTTON_CLASS}:focus-visible, .fractured-rounded-image-button:focus-visible {
        outline: 2px solid var(--focus-outlineColor, #0969da);
        outline-offset: 2px;
      }
      .${BUTTON_CLASS}[disabled], .fractured-rounded-image-button[disabled] {
        cursor: progress;
        opacity: .6;
      }
      #${SIDEBAR_ID} {
        background: var(--bgColor-default, #fff);
        border: 1px solid var(--borderColor-default, #d0d7de);
        border-radius: 14px;
        box-sizing: border-box;
        color: var(--fgColor-default, #1f2328);
        display: block;
        flex: 0 0 auto;
        grid-column: 1 / -1;
        margin-block-end: 8px;
        min-inline-size: 0;
        max-inline-size: 100%;
        overflow: hidden;
        width: 100%;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-header {
        align-items: center;
        border-bottom: 1px solid var(--borderColor-default, #d0d7de);
        display: flex;
        gap: 8px;
        justify-content: space-between;
        padding: 12px 16px;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-header strong { font-size: 16px; }
      #${SIDEBAR_ID} .fractured-spellcheck-close {
        background: transparent;
        border: 0;
        color: inherit;
        cursor: pointer;
        font-size: 18px;
        line-height: 1;
        padding: 2px 5px;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-content {
        max-height: min(40vh, 24rem);
        overflow: auto;
        padding: 14px 16px 16px;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-status-row {
        align-items: center;
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        justify-content: space-between;
        margin-bottom: 12px;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-status {
        color: var(--fgColor-muted, #59636e);
        flex: 1 1 240px;
        font-size: clamp(14px, 1.05vw, 16px);
        line-height: 1.5;
        margin: 0;
        min-width: 0;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-undo {
        appearance: none;
        align-items: center;
        background: var(--button-default-bgColor-rest, #f6f8fa);
        border: 1px solid var(--button-default-borderColor-rest, var(--borderColor-default, #d0d7de));
        border-radius: 999px;
        box-shadow: 0 1px 0 var(--button-default-shadow, rgba(27,31,36,.04));
        color: var(--fgColor-default, #1f2328);
        cursor: pointer;
        display: inline-flex;
        flex-shrink: 0;
        font-family: inherit;
        font-size: 14px;
        font-weight: 500;
        justify-content: center;
        line-height: 1.3;
        margin-inline-start: auto;
        min-height: 30px;
        padding: 5px 14px;
        transition: background-color .15s ease, border-color .15s ease;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-undo:hover {
        background: var(--button-default-bgColor-hover, #f3f4f6);
        border-color: var(--button-default-borderColor-hover, var(--borderColor-default, #d0d7de));
      }
      #${SIDEBAR_ID} .fractured-spellcheck-undo:focus-visible {
        outline: 2px solid var(--focus-outlineColor, #0969da);
        outline-offset: 2px;
      }
      #${SIDEBAR_ID} .fractured-spellcheck-error { color: var(--fgColor-danger, #cf222e); }
      #${SIDEBAR_ID} .fractured-spellcheck-diff {
        background: var(--bgColor-muted, #f6f8fa);
        border: 1px solid var(--borderColor-muted, #d8dee4);
        border-radius: 6px;
        font: clamp(13px, .94vw, 15px)/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        margin: 0;
        overflow: auto;
        padding: 8px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      #${SIDEBAR_ID}[data-wrap="false"] .fractured-spellcheck-diff { white-space: pre; overflow-wrap: normal; }
      #${SIDEBAR_ID} .fractured-spellcheck-wrap { align-items: center; display: flex; gap: 5px; font-size: 14px; }
      #${SIDEBAR_ID} .fractured-diff-pair {
        border: 1px solid var(--borderColor-muted, #d8dee4);
        border-left: 3px solid var(--fgColor-accent, #0969da);
        border-radius: 8px;
        display: block;
        margin: 8px 0;
        overflow-x: auto;
      }
      #${SIDEBAR_ID} .fractured-diff-pair > span {
        display: block;
        overflow-wrap: inherit;
        padding: 7px 10px;
        white-space: inherit;
      }
      #${SIDEBAR_ID} .fractured-diff-pair > .fractured-diff-del {
        border-bottom: 1px dashed var(--borderColor-muted, #d8dee4);
      }
      #${SIDEBAR_ID} .fractured-diff-add { background: rgba(46,160,67,.15); display: block; }
      #${SIDEBAR_ID} .fractured-diff-del { background: rgba(248,81,73,.15); display: block; }
      #${SIDEBAR_ID} .fractured-diff-add .fractured-diff-character { background: rgba(46,160,67,.4); border-radius: 2px; }
      #${SIDEBAR_ID} .fractured-diff-del .fractured-diff-character { background: rgba(248,81,73,.4); border-radius: 2px; }
      #${SIDEBAR_ID} .fractured-diff-meta { color: var(--fgColor-accent, #0969da); display: block; font-weight: 600; margin: 12px 0 6px; }
      #${SIDEBAR_ID} .fractured-spellcheck-apply {
        margin-bottom: 10px;
      }
    `;
    document.documentElement.append(style);
  }

  function visible(element) {
    return Boolean(element?.isConnected && element.getClientRects().length);
  }

  function pickField(scope, selectors) {
    const candidates = selectors.flatMap((selector) => Array.from(scope.querySelectorAll(selector)));
    return candidates.find(visible) || candidates[0] || null;
  }

  function draftFields(scope) {
    if (!(scope instanceof Element || scope instanceof Document)) return null;
    let title = pickField(scope, TITLE_SELECTORS);
    if (location.hostname === 'github.com'
      && /^\/[^/]+\/[^/]+\/issues\/new\/?$/.test(location.pathname)
      && /\.ya?ml$/i.test(new URLSearchParams(location.search).get('template') || '')) {
      // Structured issue forms use template-specific field names, rather
      // than the conventional issue[body]. Only handle an unambiguous editor.
      title ||= pickField(scope, [
        'input#issue-form-title',
        'input[name="title"]',
        'input[aria-label="Title" i]',
        'input[placeholder="Add a title" i]',
        'input[data-testid="issue-title-input"]',
      ]);
      const textareas = Array.from(scope.querySelectorAll('textarea'))
        .filter((field) => visible(field) && !field.disabled && !field.readOnly);
      return visible(title) && textareas.length === 1 ? { title, body: textareas[0] } : null;
    }
    const body = pickField(scope, BODY_SELECTORS);
    return title && body ? { title, body } : null;
  }

  function isCommentPage() {
    if (location.hostname === 'gist.github.com') {
      return /^\/[^/]+\/(?:[a-f0-9]{32}|\d+)\/?$/i.test(location.pathname);
    }
    if (/^\/[^/]+\/[^/]+\/(?:issues|pull)\/\d+(?:\/|$)/.test(location.pathname)) return true;
    if (/^\/[^/]+\/[^/]+\/discussions\/\d+\/?$/.test(location.pathname)) return true;
    if (!/^\/(?:users|orgs)\/[^/]+\/projects\/\d+(?:\/views\/\d+)?\/?$/.test(location.pathname)) return false;

    const params = new URLSearchParams(location.search);
    return params.get('pane') === 'issue' && /^[^|]+\|[^|]+\|\d+$/.test(params.get('issue') || '');
  }

  function commentFields(scope, control) {
    if (!isCommentPage() || !/\b(comment|reply|review)\b/i.test(controlText(control))) return null;

    let body = pickField(scope, COMMENT_SELECTORS);
    if (!body) {
      // GitHub sometimes gives new comment textareas no comment-specific attributes.
      const visibleTextareas = Array.from(scope.querySelectorAll('textarea')).filter(visible);
      if (visibleTextareas.length === 1) body = visibleTextareas[0];
    }
    if (!body) return null;
    const allowBlankBody = onPullRequest() && /^submit review$/i.test(controlText(control));
    return { kind: 'comment', title: null, body, allowBlankBody };
  }

  function onPullRequest() {
    return location.hostname === 'github.com'
      && /^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/.test(location.pathname);
  }

  function commitDialog(control) {
    return control.closest(COMMIT_DIALOG) || control.closest('details-dialog');
  }

  function isSuggestionDialog(scope) {
    if (!onPullRequest() || !scope) return false;
    if (/^Apply suggestion$/i.test(scope.getAttribute('aria-label') || '')) return true;
    if ([...scope.querySelectorAll('h1, h2, h3, h4, [role="heading"], .Box-title')]
      .some((heading) => /^Apply suggestion$/i.test(controlText(heading)))) return true;
    return /^\s*Apply suggestion\b/i.test(scope.textContent || '');
  }

  function contextText(element, limit = 24000) {
    const value = (element?.innerText || element?.textContent || '').trim();
    return value.length > limit ? value.slice(0, limit) + '\n[Context truncated]' : value;
  }

  function suggestionContext(origin) {
    if (!onPullRequest() || !origin) return null;
    let block = null;
    let diff = null;
    // The suggestion may have an adjacent details-dialog or a portaled modal.
    // Find its own diff, rather than harvesting unrelated review suggestions.
    for (let node = origin; node && node !== document.body; node = node.parentElement) {
      const text = node.textContent || '';
      const candidate = node.querySelector('table, .js-suggested-change, .suggested-change, [data-testid="suggested-change"]');
      if (candidate && /\bSuggested change\b/i.test(text) && /\bApply suggestion\b/i.test(text)) {
        block = node;
        diff = candidate;
        break;
      }
      if (node.matches?.('.timeline-item, #discussion_bucket, main, [role="main"]')) break;
    }
    if (!block || !contextText(diff)) return null;
    const review = block.closest('.js-inline-comments-container, .review-thread, .js-review-thread, .review-comment, .timeline-comment, [data-testid="review-thread"], [id^="discussion_r"]')
      || block.parentElement;
    const file = block.closest('[data-path], [data-file-path], .file, [data-testid="file-diff"]');
    return {
      pullRequest: location.href,
      title: contextText(document.querySelector('.js-issue-title, [data-testid="issue-title"], h1'), 2000),
      header: contextText(document.querySelector('#partial-discussion-header, .gh-header, [data-testid="pull-request-header"]'), 8000),
      description: contextText(document.querySelector('[data-testid="issue-body"], .js-discussion .timeline-comment .comment-body')),
      filePath: file?.getAttribute('data-path') || file?.getAttribute('data-file-path') || '',
      surroundingDiff: contextText(file),
      review: contextText(review),
      suggestedDiff: contextText(diff),
    };
  }

  function captureSuggestion(event) {
    if (!onPullRequest() || !(event.target instanceof Element)) return;
    const trigger = event.target.closest('button, summary, [role="button"]');
    if (!trigger || !/^Apply suggestion$/i.test(controlText(trigger))) return;
    pendingSuggestion = { url: location.href, trigger, context: suggestionContext(trigger) };
  }

  function isDeletePage() {
    return location.hostname === 'github.com'
      && /^\/[^/]+\/[^/]+\/delete\/.+/.test(location.pathname);
  }

  function isCommitAction(control) {
    const text = controlText(control);
    return COMMIT_ACTION.test(text)
      || (isDeletePage() && /^(?:delete file|commit deletion|propose deletion)$/i.test(text));
  }

  function fieldsFor(scope, control) {
    if (isCommitAction(control)) {
      const suggestion = isSuggestionDialog(scope);
      const deleting = isDeletePage();
      if (location.hostname !== 'github.com'
        || (!suggestion && !/^\/[^/]+\/[^/]+\/(?:edit|new|delete)\//.test(location.pathname))
        || (!commitDialog(scope) && !(deleting && scope === control.closest('form')))) return null;
      const title = pickField(scope, [
        'input#commit-message-input', 'input[name="message"]', 'input[aria-label="Commit message" i]',
        'input[type="text"], input:not([type])',
      ]);
      const body = pickField(scope, [
        'textarea[placeholder*="extended description" i]',
        ...(deleting ? ['textarea[name="description"]', 'textarea[aria-label*="description" i]', 'textarea#commit-description-textarea'] : []),
        ...(suggestion ? ['textarea'] : []),
      ]);
      return visible(title) && visible(body)
        ? { kind: 'commit', title, body, ...(suggestion ? { suggestion: true }
          : !deleting ? { trackCommitEdits: true } : {}) }
        : null;
    }
    return draftFields(scope) || commentFields(scope, control);
  }

  function scopeFor(control) {
    const committing = isCommitAction(control);
    const direct = committing
      ? commitDialog(control) || (isDeletePage() ? control.closest('form') : null)
      : control.closest(EDITOR_SCOPE);
    if (committing && !direct) return null;
    // Form/dialog controls must own their editor. Never fall through to an
    // unrelated composer elsewhere on the issue or PR page.
    if (direct) return fieldsFor(direct, control) ? direct : null;

    // Some GitHub composers do not use a form. Search only the nearby editor
    // wrapper, and stop at published comment cards so their Reply/Comment
    // menus cannot borrow the separate new-comment editor farther down.
    const publishedComment = '.timeline-comment, .js-comment, .react-issue-comment, '
      + '[data-testid="issue-comment"], [data-testid="comment-view"], [data-testid="comment-container"]';
    let depth = 0;
    for (let parent = control.parentElement;
      parent && parent !== document.body && depth < 5;
      parent = parent.parentElement, depth += 1) {
      if (parent.matches?.(publishedComment)) break;
      const fields = fieldsFor(parent, control);
      if (fields && visible(fields.body)) return parent;
    }
    return null;
  }

  function controlText(control) {
    return (control.textContent || control.value || control.getAttribute('aria-label') || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isSubmitControl(control) {
    const text = controlText(control);
    // "Comment actions", "Quote reply", etc. on published comments are not
    // submission buttons; their text used to match the loose word search.
    return (/^(create|submit|open|update|save)\b/i.test(text)
      || /^(comment|reply|add single comment|start a review)$/i.test(text)
      || isCommitAction(control))
      && !/\b(cancel|preview|close)\b/i.test(text);
  }

  function setControlValue(control, value) {
    const prototype = control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (setter) setter.call(control, value); else control.value = value;
    control.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertText',
      data: value,
    }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function randomJobId() {
    return globalThis.crypto?.randomUUID?.()
      || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function spellcheckPanelAnchor(editor) {
    const boundary = editor.closest?.(EDITOR_SCOPE);
    let anchor = editor;
    let safeAnchor = null;
    // The native textarea may sit in a horizontal, inline wrapper. Prefer
    // the entire Markdown editor, including its Write/Preview toolbar.
    for (let depth = 0; depth < 12 && anchor.parentElement; depth += 1) {
      const parent = anchor.parentElement;
      if (parent === document.body || anchor === boundary) break;
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(parent) : null;
      const horizontal = parent.tagName === 'SPAN' || parent.tagName === 'LABEL'
        || style?.display?.startsWith('inline')
        || (style?.display === 'flex' && !style.flexDirection?.startsWith('column'));
      if (!horizontal && !safeAnchor) safeAnchor = anchor;
      if (!horizontal) {
        const labels = [...(anchor.querySelectorAll?.('[role="tab"], button') ?? [])]
          .map(controlText);
        if (labels.some((label) => /^Write$/i.test(label))
          && labels.some((label) => /^Preview$/i.test(label))) return anchor;
      }
      if (parent === boundary) break;
      anchor = parent;
    }
    return safeAnchor || editor;
  }

  function sidebar(fallbackAnchor) {
    injectStyles();
    const editor = sidebarFields?.body;
    const anchor = editor?.isConnected && editor.parentElement
      ? spellcheckPanelAnchor(editor) : fallbackAnchor;
    const mount = (panel) => {
      if (anchor?.isConnected && anchor.parentElement) {
        // Keep the result with the exact composer that started the job,
        // including inline review replies and portaled commit dialogs.
        if (anchor.previousElementSibling !== panel) anchor.before(panel);
      } else if (!panel.isConnected) {
        // An editor may have disappeared. Keep any status in normal flow.
        document.body.append(panel);
      }
    };
    let aside = document.getElementById(SIDEBAR_ID);
    if (aside) {
      mount(aside);
      return aside;
    }

    aside = document.createElement('aside');
    aside.id = SIDEBAR_ID;
    aside.setAttribute('data-wrap', String(wrapDiffLines));
    aside.setAttribute('aria-live', 'polite');
    aside.innerHTML = `
      <div class="fractured-spellcheck-header">
        <strong>✨ Spellcheck Only</strong>
        <label class="fractured-spellcheck-wrap"><input type="checkbox"> Wrap lines</label>
        <button class="fractured-spellcheck-close" type="button" aria-label="Close spellcheck changes">×</button>
      </div>
      <div class="fractured-spellcheck-content"></div>
    `;
    aside.querySelector('.fractured-spellcheck-close').addEventListener('click', dismissSidebar);
    const wrapInput = aside.querySelector('.fractured-spellcheck-wrap input');
    wrapInput.checked = wrapDiffLines;
    wrapInput.addEventListener('change', () => {
      setDiffWrap(wrapInput.checked);
      void chrome.storage.local.set({ [WRAP_KEY]: wrapDiffLines });
    });
    mount(aside);
    return aside;
  }

  function setDiffWrap(enabled) {
    wrapDiffLines = enabled !== false;
    const aside = document.getElementById(SIDEBAR_ID);
    if (!aside) return;
    aside.setAttribute('data-wrap', String(wrapDiffLines));
    aside.querySelector('.fractured-spellcheck-wrap input').checked = wrapDiffLines;
  }

  function changedCharacters(before, after) {
    const a = Array.from(before);
    const b = Array.from(after);
    const removed = new Set();
    const added = new Set();
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
    const rows = endA - start;
    const cols = endB - start;
    // Bound memory for unusually large replacements while retaining shared edges.
    if (rows * cols > 250000) {
      for (let i = start; i < endA; i += 1) removed.add(i);
      for (let j = start; j < endB; j += 1) added.add(j);
      return { removed, added };
    }
    const table = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
    for (let i = rows - 1; i >= 0; i -= 1) {
      for (let j = cols - 1; j >= 0; j -= 1) {
        table[i][j] = a[start + i] === b[start + j]
          ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < rows || j < cols) {
      if (i < rows && j < cols && a[start + i] === b[start + j]) { i += 1; j += 1; }
      else if (j < cols && (i >= rows || table[i][j + 1] >= table[i + 1][j])) { added.add(start + j); j += 1; }
      else { removed.add(start + i); i += 1; }
    }
    return { removed, added };
  }

  function lineClass(line) {
    if (line === 'Title' || line === 'Body') {
      return 'fractured-diff-meta';
    }
    if (line.startsWith('+')) return 'fractured-diff-add';
    if (line.startsWith('-')) return 'fractured-diff-del';
    return '';
  }

  // Break a changed paragraph into local word-level hunks without rewriting the draft.
  // Shared nearby words give context while distant edits get independent before/after pairs.
  function changedTextSnippets(before, after) {
    const original = String(before).match(/\s+|\S+/gu) || [];
    const corrected = String(after).match(/\s+|\S+/gu) || [];
    if (!original.length || !corrected.length || original.length * corrected.length > 200000) {
      return [{ before, after }];
    }
    const table = Array.from(
      { length: original.length + 1 },
      () => new Uint16Array(corrected.length + 1),
    );
    for (let i = original.length - 1; i >= 0; i -= 1) {
      for (let j = corrected.length - 1; j >= 0; j -= 1) {
        table[i][j] = original[i] === corrected[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    const operations = [];
    let i = 0;
    let j = 0;
    while (i < original.length || j < corrected.length) {
      if (i < original.length && j < corrected.length && original[i] === corrected[j]) {
        operations.push([' ', original[i]]);
        i += 1;
        j += 1;
      } else if (j < corrected.length
        && (i >= original.length || table[i][j + 1] >= table[i + 1][j])) {
        operations.push(['+', corrected[j++]]);
      } else {
        operations.push(['-', original[i++]]);
      }
    }
    const changes = operations.flatMap(([type], index) => type === ' ' ? [] : [index]);
    if (!changes.length) return [{ before, after }];
    const groups = [];
    let first = changes[0];
    let last = first;
    for (const index of changes.slice(1)) {
      if (index - last <= 8) {
        last = index;
      } else {
        groups.push([first, last]);
        first = last = index;
      }
    }
    groups.push([first, last]);
    return groups.map(([from, to]) => {
      const start = Math.max(0, from - 4);
      const end = Math.min(operations.length, to + 5);
      const clippedStart = start > 0 ? '… ' : '';
      const clippedEnd = end < operations.length ? ' …' : '';
      const snippet = (excluded) => clippedStart
        + operations.slice(start, end).filter(([type]) => type !== excluded)
          .map(([, value]) => value).join('').trim()
        + clippedEnd;
      return { before: snippet('+'), after: snippet('-') };
    });
  }

  function renderDiff(pre, text) {
    pre.replaceChildren();
    const lines = text.split('\n');
    const addLine = (pair, prefix, value, highlights) => {
      const span = document.createElement('span');
      span.className = prefix === '-' ? 'fractured-diff-del' : 'fractured-diff-add';
      span.append(document.createTextNode(prefix));
      let segment = '';
      let marked = false;
      const flush = () => {
        if (!segment) return;
        const part = document.createElement('span');
        if (marked) part.className = 'fractured-diff-character';
        part.textContent = segment;
        span.append(part);
        segment = '';
      };
      Array.from(value).forEach((character, offset) => {
        if (highlights.has(offset) !== marked) {
          flush();
          marked = highlights.has(offset);
        }
        segment += character;
      });
      flush();
      pair.append(span);
    };
    for (let index = 0; index < lines.length;) {
      const kind = lineClass(lines[index]);
      if (kind === 'fractured-diff-meta') {
        const label = document.createElement('span');
        label.className = kind;
        label.textContent = lines[index++];
        pre.append(label);
        continue;
      }
      if (kind !== 'fractured-diff-add' && kind !== 'fractured-diff-del') {
        // Unchanged lines are omitted from the compact review; changed snippets
        // include a few shared words and ellipses to retain local context.
        index += 1;
        continue;
      }
      const additions = [];
      const deletions = [];
      while (index < lines.length && /^fractured-diff-(add|del)$/.test(lineClass(lines[index]))) {
        (lines[index][0] === '+' ? additions : deletions).push(lines[index++].slice(1));
      }
      for (let position = 0; position < Math.max(additions.length, deletions.length); position += 1) {
        const before = deletions[position];
        const after = additions[position];
        const snippets = before !== undefined && after !== undefined
          ? changedTextSnippets(before, after)
          : [{ before, after }];
        for (const snippet of snippets) {
          const pair = document.createElement('span');
          pair.className = 'fractured-diff-pair';
          const changes = changedCharacters(snippet.before ?? '', snippet.after ?? '');
          if (snippet.before !== undefined) addLine(pair, '-', snippet.before, changes.removed);
          if (snippet.after !== undefined) addLine(pair, '+', snippet.after, changes.added);
          pre.append(pair);
        }
      }
    }
  }

  function dismissSidebar() {
    document.getElementById(SIDEBAR_ID)?.remove();
    sidebarUrl = null;
    sidebarFields = null;
    activeJob = null;
    activeFields = null;
    resetEnhancerButtons();
  }

  function checkSidebarContext() {
    if (sidebarUrl === null) return;
    if (sidebarUrl !== location.href || (sidebarFields && (
      !sidebarFields.body.isConnected
      || (sidebarFields.title && !sidebarFields.title.isConnected)
      || (!sidebarFields.body.value && !sidebarFields.title?.value)
    ))) dismissSidebar();
  }

  function showSidebar({ status, diff = '', error = false, apply = null, undo = null, anchor = null }) {
    sidebarUrl = location.href;
    const aside = sidebar(anchor);
    const content = aside.querySelector('.fractured-spellcheck-content');
    content.replaceChildren();

    const statusRow = document.createElement('div');
    statusRow.className = 'fractured-spellcheck-status-row';
    const statusNode = document.createElement('p');
    statusNode.className = `fractured-spellcheck-status${error ? ' fractured-spellcheck-error' : ''}`;
    statusNode.textContent = status;
    statusRow.append(statusNode);
    if (undo) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'Button--secondary Button--small fractured-spellcheck-undo';
      button.textContent = 'Undo';
      button.title = 'Restore the draft as it was before spellcheck';
      button.addEventListener('click', undo);
      statusRow.append(button);
    }
    content.append(statusRow);

    if (apply) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'Button--secondary Button--small fractured-spellcheck-apply';
      button.textContent = 'Apply spellcheck anyway';
      button.addEventListener('click', apply, { once: true });
      content.append(button);
    }

    if (diff) {
      const pre = document.createElement('pre');
      pre.className = 'fractured-spellcheck-diff';
      renderDiff(pre, diff);
      content.append(pre);
    }
  }

  function splitLines(value) {
    return String(value ?? '').replace(/\r\n/g, '\n').split('\n');
  }

  function lineOperations(before, after) {
    const a = splitLines(before);
    const b = splitLines(after);
    if (a.join('\n') === b.join('\n')) return a.map((line) => [' ', line]);

    if (a.length * b.length > 40000) {
      return [
        ...a.map((line) => ['-', line]),
        ...b.map((line) => ['+', line]),
      ];
    }

    const rows = a.length + 1;
    const cols = b.length + 1;
    const table = Array.from({ length: rows }, () => new Uint16Array(cols));

    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i][j] = a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }

    const operations = [];
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        operations.push([' ', a[i]]);
        i += 1;
        j += 1;
      } else if (j < b.length && (i >= a.length || table[i][j + 1] >= table[i + 1][j])) {
        operations.push(['+', b[j]]);
        j += 1;
      } else {
        operations.push(['-', a[i]]);
        i += 1;
      }
    }
    // Keep unchanged lines as anchors, but use conventional unified-diff
    // ordering within each contiguous change block: deletions before additions.
    const ordered = [];
    for (let start = 0; start < operations.length;) {
      if (operations[start][0] === ' ') {
        ordered.push(operations[start]);
        start += 1;
        continue;
      }
      let end = start;
      while (end < operations.length && operations[end][0] !== ' ') end += 1;
      const changes = operations.slice(start, end);
      ordered.push(
        ...changes.filter(([prefix]) => prefix === '-'),
        ...changes.filter(([prefix]) => prefix === '+'),
      );
      start = end;
    }
    return ordered;
  }

  function fileDiff(name, before, after) {
    if (String(before ?? '') === String(after ?? '')) return '';
    const body = lineOperations(before, after).map(([prefix, line]) => `${prefix}${line}`);
    return [name, ...body].join('\n');
  }

  function draftDiff(original, result, kind = 'draft') {
    if (kind === 'comment') {
      if (original.body === result.body) return '';
      return lineOperations(original.body, result.body)
        .map(([prefix, line]) => `${prefix}${line}`).join('\n');
    }
    return [
      fileDiff('Title', original.title, result.title),
      fileDiff('Body', original.body, result.body),
    ].filter(Boolean).join('\n');
  }

  function undoSpellcheck(fields, original, applied, pendingImages, selection) {
    if (!fields.body.isConnected || (fields.title && !fields.title.isConnected)) {
      showSidebar({ status: 'Cannot undo: the original editor is no longer open.', error: true });
      return;
    }
    const changedAfter = (selection?.title !== false && (fields.title?.value ?? '') !== applied.title)
      || (selection?.body !== false && fields.body.value !== applied.body);
    if (changedAfter && !window.confirm(
      'You edited the draft after spellcheck. Undo will also discard those newer edits. Restore the original draft?',
    )) return;

    if (fields.title && selection?.title !== false) setControlValue(fields.title, original.title);
    if (selection?.body !== false) setControlValue(fields.body, original.body);
    globalThis.fracturedSpellcheckSubmitConfirmation?.markUnchecked(fields);
    // Finalized images no longer have active staging entries. Restore their
    // rounded files so original pending-image placeholders remain usable.
    globalThis.fracturedSpellcheckImages?.restorePending?.(fields.body, pendingImages);
    showSidebar({ status: 'Undid spellcheck. Restored the original draft.' });
  }

  function resetEnhancerButtons() {
    document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((button) => {
      button.disabled = false;
      button.textContent = '✨';
    });
  }

  function previewIsSelected(scope) {
    return [...scope.querySelectorAll('button, [role="tab"]')].some((tab) =>
      /^Preview$/i.test(controlText(tab))
      && (tab.getAttribute('aria-selected') === 'true'
        || tab.getAttribute('aria-pressed') === 'true'
        || tab.getAttribute('data-state') === 'active'
        || tab.matches?.('[aria-current="page"], .selected, .active')));
  }

  async function writableFieldsFor(scope, submitControl) {
    // GitHub can replace the submit button as the draft changes while keeping
    // the editor and injected toolbar mounted. Read from their shared scope.
    let fields = fieldsFor(scope, submitControl);
    if (fields && visible(fields.body) && !previewIsSelected(scope)) return fields;

    // GitHub hides or replaces the Markdown textarea while Preview is open.
    // Return to Write before reading it, so spelling is checked against the
    // editable source rather than an absent or stale preview.
    const writeTab = [...scope.querySelectorAll('button, [role="tab"], a')]
      .find((tab) => /^Write$/i.test(controlText(tab)));
    if (!writeTab) return fields && visible(fields.body) ? fields : null;

    writeTab.click();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      fields = fieldsFor(scope, submitControl);
      if (fields && visible(fields.body)) return fields;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return null;
  }

  async function launchSpellcheck(control, scope, submitControl, selection = null) {
    const fields = await writableFieldsFor(scope, submitControl);
    if (!fields) {
      dismissSidebar();
      showSidebar({ status: 'Switch to Write to spellcheck this draft.', error: true, anchor: control.parentElement });
      return;
    }

    const original = {
      title: selection?.title === false ? '' : fields.title?.value ?? '',
      body: selection?.body === false ? '' : fields.body.value,
    };
    if (!original.title.trim() && !original.body.trim() && !fields.suggestion) return;

    const suggestion = fields.suggestion
      ? suggestionContext(scope) || (pendingSuggestion?.url === location.href
        && pendingSuggestion.trigger.isConnected ? pendingSuggestion.context : null)
      : null;
    if (fields.suggestion && !suggestion) {
      dismissSidebar();
      sidebarFields = fields;
      showSidebar({ status: 'Could not locate the selected suggestion diff. Reopen Apply suggestion and try again.', error: true });
      return;
    }

    const job = {
      id: randomJobId(),
      status: 'pending',
      sourceUrl: location.href,
      createdAt: Date.now(),
      kind: fields.kind || 'draft',
      ...(suggestion ? { suggestionContext: suggestion } : {}),
      original,
    };

    activeJob = job;
    activeFields = selection ? { ...fields, selection } : fields;
    sidebarFields = fields;
    control.disabled = true;
    control.textContent = '…';
    showSidebar({ status: fields.suggestion
      ? 'Generating a commit title from the GitHub suggestion and PR context…'
      : fields.kind === 'commit'
      ? 'Running Spellcheck Only on the commit message…'
      : fields.kind === 'comment'
      ? 'Correcting the comment…'
      : !original.title.trim() && original.body.trim()
        ? 'Generating a title and proofreading the body…'
        : 'Running Spellcheck Only on the title and body…' });

    await chrome.storage.local.set({ [JOB_KEY]: job });
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'fractured:open-spellcheck',
        jobId: job.id,
      });
      if (!response?.ok) throw new Error(response?.error || 'Could not open ChatGPT for spellcheck.');
    } catch (error) {
      await chrome.storage.local.set({
        [JOB_KEY]: {
          ...job,
          status: 'error',
          error: error?.message || 'Could not open ChatGPT for spellcheck.',
        },
      });
    }
  }

  async function applyResult(job, { force = false } = {}) {
    if (!activeFields || !activeJob || activeJob.id !== job.id) return;
    const result = job.result;
    if (!result || typeof result.title !== 'string' || typeof result.body !== 'string') return;
    const fields = activeFields;
    const original = activeJob.original;
    if (fields.title && fields.kind !== 'commit' && !original.title.trim()
      && original.body.trim() && !result.title.trim()) {
      showSidebar({
        status: 'ChatGPT did not generate a title. The GitHub draft was left unchanged.',
        error: true,
      });
      resetEnhancerButtons();
      return;
    }

    if (!fields.body.isConnected || (fields.title && !fields.title.isConnected)) {
      showSidebar({ status: 'The original editor was closed before spellcheck finished. No changes were applied.', error: true });
      resetEnhancerButtons();
      return;
    }
    const selection = fields.selection;
    const current = {
      title: selection?.title === false ? '' : fields.title?.value ?? '',
      body: selection?.body === false ? '' : fields.body.value,
    };
    const unchanged = current.title === original.title && current.body === original.body;
    const diff = draftDiff(original, result, activeJob.kind);
    const links = globalThis.fracturedSpellcheckLinks;
    if (!links?.sameLinks(original, result)) {
      showSidebar({
        status: 'Spellcheck changed or added a Markdown link, URL, or HTML image. No changes were applied to your draft.',
        error: true, diff,
      });
      resetEnhancerButtons();
      return;
    }
    const images = globalThis.fracturedSpellcheckImages;
    if (images && !images.validate(original.body, result.body)) {
      showSidebar({
        status: 'Spellcheck altered an image placeholder. No changes were applied; your staged image remains safe.',
        error: true, diff,
      });
      resetEnhancerButtons();
      return;
    }

    if (!force && !unchanged) {
      showSidebar({
        status: 'Spellcheck finished, but the draft changed while it was running, so Fractured did not overwrite your newer edits.',
        diff,
        apply: () => void applyResult(job, { force: true }),
      });
      resetEnhancerButtons();
      return;
    }

    const pendingImages = images?.snapshotPending?.(fields.body) || [];
    if (fields.title && selection?.title !== false) setControlValue(fields.title, result.title);
    if (!fields.suggestion && selection?.body !== false) setControlValue(fields.body, result.body);
    let status;
    let error = false;
    try {
      const uploaded = await images?.finalize(fields.body) || 0;
      checkSidebarContext();
      if (activeJob?.id !== job.id) return;
      if (images?.hasUnresolved(fields.body)) {
        throw new Error('One or more image placeholders still need their original files; attach them again before submitting.');
      }
      status = `${diff ? 'Applied spellcheck.' : 'Spellcheck found no changes.'}${uploaded ? ` Uploaded ${uploaded} rounded image${uploaded === 1 ? '' : 's'} and inserted the final GitHub link${uploaded === 1 ? '' : 's'}.` : ''}`;
    } catch (uploadError) {
      if (activeJob?.id !== job.id) return;
      status = `Spellcheck applied, but image upload was not completed: ${uploadError.message}`;
      error = true;
    }
    checkSidebarContext();
    if (activeJob?.id !== job.id) return;
    const applied = { title: fields.title?.value ?? '', body: fields.body.value };
    if (!error) globalThis.fracturedSpellcheckSubmitConfirmation?.markChecked(fields);
    const hasChanges = (selection?.title !== false && applied.title !== original.title)
      || (selection?.body !== false && applied.body !== original.body);
    showSidebar({
      status, error, diff,
      undo: hasChanges ? () => undoSpellcheck(fields, original, applied, pendingImages, selection) : null,
    });
    resetEnhancerButtons();
  }

  function handleJob(job) {
    checkSidebarContext();
    if (!activeJob || !job || job.id !== activeJob.id) return;
    if (job.status === 'complete') {
      void applyResult(job);
      return;
    }
    if (job.status === 'error') {
      showSidebar({
        status: job.error || 'Spellcheck Only could not finish this draft.',
        error: true,
      });
      resetEnhancerButtons();
    }
  }

  function createImageButton(fields) {
    const attach = document.createElement('button');
    attach.type = 'button';
    attach.className = 'fractured-rounded-image-button';
    attach.textContent = '🖼️';
    attach.title = 'Add rounded image (upload after spellcheck)';
    attach.setAttribute('aria-label', attach.title);
    attach.addEventListener('click', () => {
      globalThis.fracturedSpellcheckImageDialog.open({
        trigger: attach,
        editor: fields.body,
        add: (file) => globalThis.fracturedSpellcheckImages.add(fields.body, file),
        onAdded: (count) => {
          sidebarFields = fields;
          showSidebar({ status: count + ' image(s) inserted as local placeholders. Run ✨ Spellcheck Only to upload the rounded PNGs and replace their placeholders with final GitHub links.' });
        },
      });
    });
    return attach;
  }

  const enhancerControls = new WeakMap();

  function createEnhancer(control, scope, fields) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON_CLASS;
    button.textContent = '✨';
    button.title = fields.suggestion
      ? 'Generate commit title from the review suggestion and PR context'
      : fields.kind === 'commit'
      ? 'Spellcheck Only'
      : fields.kind === 'comment'
      ? 'Spellcheck this comment'
      : 'Spellcheck title and body; generate a title if blank';
    button.setAttribute('aria-label', button.title);
    const mount = { control, body: fields.body };
    enhancerControls.set(button, mount);
    button.addEventListener('click', () => void launchSpellcheck(button, scope, mount.control));
    // Share the native button's row without moving the submit control.
    const actions = document.createElement('span');
    actions.className = 'fractured-spellcheck-actions';
    if (fields.kind !== 'commit' && globalThis.fracturedSpellcheckImageDialog) {
      actions.append(createImageButton(fields));
    }
    actions.append(button);
    const parent = control.parentElement;
    const layout = parent && typeof getComputedStyle === 'function'
      ? getComputedStyle(parent) : null;
    const nativeLayout = layout && /^(inline-)?(flex|grid)$/.test(layout.display);
    const nativeGap = nativeLayout ? parseFloat(layout.columnGap) : NaN;
    const floatedSubmit = typeof getComputedStyle === 'function'
      && /^(left|right)$/.test(getComputedStyle(control).float);
    control.before(actions);
    // A button-only footer can safely be laid out as one non-wrapping, right-
    // aligned row. In constrained columns it overflows toward the left, keeping
    // the GitHub submit button at its original right edge.
    const buttonOnlyFooter = parent && [...parent.children].every((child) =>
      child === actions || child === control
        || child.matches('button, input[type="submit"], input[type="hidden"]'));
    if (buttonOnlyFooter) {
      parent.classList.add('fractured-spellcheck-submit-row');
      actions.style.marginInlineEnd = '0';
      if (nativeGap > 0) {
        parent.style.columnGap = `${nativeGap}px`;
        actions.style.gap = `${nativeGap}px`;
      }
    } else if (nativeGap > 0) {
      // Respect existing flexible toolbars with other GitHub controls.
      actions.style.gap = `${nativeGap}px`;
      actions.style.marginInlineEnd = '0';
    } else if (floatedSubmit && !nativeLayout) {
      // Compare forms use floated split submit buttons. Although
      // inserted before it in the DOM, our actions render to its right, so
      // the separating margin belongs on the actions' start edge.
      actions.style.marginInlineStart = '8px';
      actions.style.marginInlineEnd = '0';
    } else {
      // A complex block footer is not safe to turn into a flex container.
      actions.classList.add('fractured-spellcheck-actions--stacked');
    }
    if (fields.kind === 'commit') {
      // Suggestion context is sent only through its explicit sparkle control.
      if (!fields.suggestion) {
        globalThis.fracturedSpellcheckSubmitConfirmation?.bind(control, fields, button, scope,
          (selection) => void launchSpellcheck(button, scope, mount.control, selection));
      }
      return;
    }

    // Prevent publishing provisional URLs, including with keyboard submission.
    scope.addEventListener('submit', (event) => {
      globalThis.fracturedSpellcheckImages?.preventUnresolvedSubmission(event, fields.body);
    }, true);
    control.addEventListener('click', (event) => {
      globalThis.fracturedSpellcheckImages?.preventUnresolvedSubmission(event, fields.body);
    }, true);
    globalThis.fracturedSpellcheckSubmitConfirmation?.bind(control, fields, button, scope);
  }

  function scan() {
    checkSidebarContext();
    injectStyles();
    const controls = document.querySelectorAll('button, input[type="submit"]');
    for (const control of controls) {
      if (control.hasAttribute(BUTTON_BOUND) || !isSubmitControl(control)) continue;
      const scope = scopeFor(control);
      const fields = scope && fieldsFor(scope, control);
      if (!fields) continue;
      const existing = scope.querySelector(`.${BUTTON_CLASS}`);
      if (existing) {
        const mount = enhancerControls.get(existing);
        // GitHub can replace its Comment button when the editor becomes dirty,
        // while leaving our adjacent controls and the draft itself in place.
        if (fields.kind !== 'comment' || !mount || mount.body !== fields.body
          || mount.control.isConnected) continue;
        mount.control = control;
        control.setAttribute(BUTTON_BOUND, 'true');
        globalThis.fracturedSpellcheckSubmitConfirmation?.bind(control, fields, existing, scope);
        continue;
      }
      control.setAttribute(BUTTON_BOUND, 'true');
      createEnhancer(control, scope, fields);
    }
  }

  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    queueMicrotask(() => {
      scanQueued = false;
      scan();
    });
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[WRAP_KEY]) setDiffWrap(changes[WRAP_KEY].newValue);
    if (changes[JOB_KEY]) handleJob(changes[JOB_KEY].newValue);
  });
  chrome.storage.local?.get?.(WRAP_KEY).then((stored) => setDiffWrap(stored[WRAP_KEY]));

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('turbo:load', scheduleScan);
  document.addEventListener('pjax:end', scheduleScan);
  document.addEventListener('turbo:before-cache', dismissSidebar);
  document.addEventListener('turbo:submit-end', (event) => {
    if (event.detail?.success && sidebarFields
      && event.target.contains(sidebarFields.body)) dismissSidebar();
  });
  document.addEventListener('click', captureSuggestion, true);
  document.addEventListener('input', scheduleScan, true);
  document.addEventListener('change', scheduleScan, true);
  window.addEventListener('popstate', scheduleScan);
  window.addEventListener('pagehide', dismissSidebar);
  scan();
})();
