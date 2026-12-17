(() => {
  'use strict';

  const ID = 'fractured-fix-ci';
  const TITLE = 'h1.gh-header-title, #partial-discussion-header h1, '
    + '[data-testid="pull-request-title"], [data-testid="pull-request-header"] h1, main h1';
  const HEADER = '[data-testid="pull-request-header"], #partial-discussion-header, .gh-header';
  const BUTTON = 'button, summary, [role="button"]';
  const BELL = 'svg.octicon-bell, svg.octicon-bell-fill, svg.octicon-bell-slash, svg.octicon-bell-disabled';
  const PARAM = 'fractured-fix-ci';
  const PR_PATH = /^\/[\w.-]+\/[\w.-]+\/pull\/\d+(?=\/|$)/;

  function prepareChat() {
    const prPath = new URLSearchParams(location.hash.slice(1)).get(PARAM);
    if (location.pathname !== '/' || !prPath || prPath.match(PR_PATH)?.[0] !== prPath) return;
    const prompt = 'fix ci https://github.com' + prPath;
    const deadline = Date.now() + 30_000;
    let prepared = false;

    function clearHandoff() {
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(history.state, '', url);
    }

    function submitPrompt() {
      if (location.pathname !== '/' || Date.now() >= deadline) return;
      const composer = document.querySelector(
        '#prompt-textarea[contenteditable="true"], textarea#prompt-textarea, '
        + '[data-composer-markdown][contenteditable="true"]',
      );
      if (!composer?.getClientRects().length) {
        window.setTimeout(submitPrompt, 100);
        return;
      }

      const draft = composer.value ?? composer.textContent;
      if (!prepared && draft?.trim() !== prompt) {
        if (draft?.trim()) {
          clearHandoff();
          return;
        }
        composer.focus({ preventScroll: true });
        if (composer.isContentEditable) {
          const range = document.createRange();
          range.selectNodeContents(composer);
          range.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        } else {
          composer.setSelectionRange(0, 0);
        }
        document.execCommand('insertText', false, prompt);
      }

      if ((composer.value ?? composer.textContent)?.trim() !== prompt) {
        if (prepared) clearHandoff();
        else window.setTimeout(submitPrompt, 100);
        return;
      }
      prepared = true;

      const send = [...document.querySelectorAll(
        'button[data-testid="send-button"], button[data-testid="composer-submit-button"], '
        + 'button[aria-label="Send" i], button[aria-label="Send message" i], '
        + 'button[aria-label="Send prompt" i]',
      )].find(button => button.getClientRects().length && !button.disabled
        && !/^(?:Stop|Voice)/i.test(button.getAttribute('aria-label') || '')
        && button.getAttribute('aria-disabled') !== 'true');
      if (!send) {
        window.setTimeout(submitPrompt, 100);
        return;
      }
      clearHandoff();
      send.click();
    }

    submitPrompt();
  }

  if (location.hostname === 'chatgpt.com') {
    prepareChat();
    return;
  }

  const ENABLE_KEY = 'fixCiEnabled';
  const INSTANCE = Symbol.for('fractured.fixCi.reconciler');
  if (globalThis[INSTANCE]) {
    globalThis[INSTANCE]();
    return;
  }

  let enabled = false;
  let queued = false;

  function matchesControl(control, icon, name) {
    return control.querySelector(icon)
      || name.test(control.getAttribute('aria-label') || control.getAttribute('title') || '');
  }

  function findCodeAction(title) {
    const header = title.closest(HEADER);
    // New PR tabs can render the title and toolbar without a named wrapper.
    // Walk the title region only; never scan the repo nav or the PR body.
    for (let region = title.parentElement, depth = 0;
      region && depth < 6 && !region.matches('main, body, [role="main"]');
      region = region.parentElement, depth++) {
      for (const control of region.querySelectorAll(BUTTON)) {
        if (control.closest('nav, [role="navigation"], [role="tablist"]')) continue;
        if (!matchesControl(control, 'svg.octicon-code', /^(?:code|check ?out(?:(?: this)? pull request)?)$/i)) continue;
        if (!control.matches('summary, [aria-haspopup], [aria-expanded]')) continue;
        // Walk out through an optional native button/tooltip wrapper. The
        // neighboring subscription bell identifies the top PR action cluster.
        for (let item = control; item.parentElement && item !== region; item = item.parentElement) {
          const neighbor = item.nextElementSibling;
          if (!neighbor) continue;
          const subscriptions = [
            ...(neighbor.matches(BUTTON) ? [neighbor] : []),
            ...neighbor.querySelectorAll(BUTTON),
          ];
          if (subscriptions.some(candidate => matchesControl(candidate, BELL,
            /^(?:subscribe|unsubscribe|notifications)(?: to this pull request)?$/i))) return item;
        }
      }
      if (region === header) break;
    }
    return null;
  }

  function refresh() {
    queued = false;
    // A restored Turbo snapshot can contain more than one previous copy.
    // Limit cleanup to this feature's own anchors, never other rail actions.
    const owned = [...document.querySelectorAll('a#' + ID)];
    if (!enabled) {
      owned.forEach(link => link.remove());
      return;
    }
    const match = location.pathname.match(PR_PATH);
    const title = match && document.querySelector(TITLE);
    const code = title && findCodeAction(title);
    if (!code) {
      // Don't fall back to the title or sidebar while a tab is remounting.
      owned.forEach(link => link.remove());
      return;
    }
    const preferred = code.previousElementSibling;
    const existing = owned.includes(preferred) ? preferred : owned[0];
    for (const duplicate of owned) if (duplicate !== existing) duplicate.remove();

    const chatUrl = new URL('https://chatgpt.com/');
    chatUrl.hash = new URLSearchParams({ [PARAM]: match[0] }).toString();

    const link = existing || document.createElement('a');
    if (!existing) {
      link.id = ID;
      link.className = 'btn btn-sm';
      link.textContent = '🔮';
      link.title = 'Open ChatGPT to fix this pull request’s CI';
      link.setAttribute('aria-label', 'Fix CI in ChatGPT');
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.display = 'inline-grid';
      link.style.placeItems = 'center';
      link.style.boxSizing = 'border-box';
      link.style.width = '32px';
      link.style.height = '32px';
      link.style.padding = '0';
      link.style.flexShrink = '0';
    }
    if (link.href !== chatUrl.href) link.href = chatUrl.href;
    link.style.marginInlineStart = '';
    if (code.previousElementSibling !== link) code.before(link);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    queueMicrotask(refresh);
  }

  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  document.addEventListener('turbo:load', schedule);
  document.addEventListener('pjax:end', schedule);
  window.addEventListener('popstate', schedule);
  globalThis[INSTANCE] = schedule;
  let receivedChange = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[ENABLE_KEY]) return;
    receivedChange = true;
    enabled = changes[ENABLE_KEY].newValue !== false;
    schedule();
  });
  void chrome.storage.local.get({ [ENABLE_KEY]: true }).then(settings => {
    if (!receivedChange) enabled = settings[ENABLE_KEY] !== false;
    schedule();
  }).catch(() => schedule());
})();
