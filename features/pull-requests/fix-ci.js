(() => {
  'use strict';

  const ID = 'fractured-fix-ci';
  const SIDEBAR_HOLDER_ID = 'fractured-pr-sidebar-toggle-holder';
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

  let queued = false;

  function refresh() {
    queued = false;
    const existing = document.getElementById(ID);
    const match = location.pathname.match(PR_PATH);
    const holder = match && document.getElementById(SIDEBAR_HOLDER_ID);
    const title = match && !holder && document.querySelector(
      'h1.gh-header-title, #partial-discussion-header h1, '
      + '[data-testid="pull-request-title"], [data-testid="pull-request-header"] h1, main h1',
    );
    if (!holder && !title) {
      existing?.remove();
      return;
    }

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
    if (holder) {
      link.style.marginInlineStart = '';
      if (holder.firstElementChild !== link) holder.prepend(link);
    } else {
      link.style.marginInlineStart = '8px';
      if (title.nextElementSibling !== link) title.after(link);
    }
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
  schedule();
})();
