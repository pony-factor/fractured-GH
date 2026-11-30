(async () => {
  'use strict';

  const SETTING = 'hidePullRequestProtip';
  const INBOX_PROTIP_STYLE_ID = 'fractured-github-hide-inbox-protip';
  const INBOX_PROTIP_ATTRIBUTE = 'data-fractured-github-inbox-protip';
  const INBOX_NOTICE_SELECTOR = 'p, div, aside';
  const INBOX_PAGINATION_SELECTOR = '.js-notifications-list-paginator-buttons, .js-notifications-list-paginator-counts';
  const NOTICE_SELECTOR = 'p, div, span, small';
  const CONTROL_SELECTOR = 'button, input, textarea, select, form, [role="button"]';
  const hiddenTips = new Set();
  let enabled = false;
  let scheduled = false;

  function normalizeText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function isProtip(element) {
    const text = normalizeText(element.textContent);
    if (/^(?:ProTip|Tip)!\s+Add \.patch or \.diff to the end of URLs for Git['’]s plaintext views\.?$/i.test(text)) {
      return true;
    }
    if (!/^(?:ProTip|Tip)!\s+Add comments to specific lines under Files changed\.?$/i.test(text)) {
      return false;
    }
    return [...element.querySelectorAll('a')].some((link) => (
      /^Files changed\.?$/i.test(normalizeText(link.textContent))
    ));
  }

  function hasControls(element) {
    return element.querySelectorAll(CONTROL_SELECTOR).length > 0;
  }

  function markInboxProtips() {
    for (const label of document.querySelectorAll('strong, b')) {
      if (!/^ProTip!$/i.test(normalizeText(label.textContent))) continue;
      if (label.closest('.js-notifications-list')) continue;
      let tip = label.closest(INBOX_NOTICE_SELECTOR);
      if (!tip || hasControls(tip) || tip.querySelector(INBOX_PAGINATION_SELECTOR)) continue;
      const text = normalizeText(tip.textContent);
      if (!/^ProTip!\s+\S/i.test(text)) continue;

      // Include the icon wrapper when it contains only the tip.
      while (tip.parentElement?.matches(INBOX_NOTICE_SELECTOR)
        && normalizeText(tip.parentElement.textContent) === text && !hasControls(tip.parentElement)
        && !tip.parentElement.querySelector(INBOX_PAGINATION_SELECTOR)) {
        tip = tip.parentElement;
      }
      tip.setAttribute(INBOX_PROTIP_ATTRIBUTE, '');
    }
  }

  function hideMatchingProtips(root = document) {
    if (!enabled) return;

    const candidates = [];
    if (root instanceof Element && root.matches(NOTICE_SELECTOR)) candidates.push(root);
    if (typeof root.querySelectorAll === 'function') {
      candidates.push(...root.querySelectorAll(NOTICE_SELECTOR));
    }

    for (const candidate of candidates) {
      if (candidate.hidden || !isProtip(candidate) || hasControls(candidate)) continue;

      // Hide the icon and tip together, without hiding the neighboring comment editor.
      let tip = candidate;
      while (tip.parentElement?.matches(NOTICE_SELECTOR)
        && isProtip(tip.parentElement) && !hasControls(tip.parentElement)) {
        tip = tip.parentElement;
      }
      if (tip.hidden) continue;
      tip.hidden = true;
      hiddenTips.add(tip);
    }
  }

  function refresh() {
    scheduled = false;
    if (!enabled) return;
    if (/^\/notifications\/?$/.test(location.pathname)) markInboxProtips();
    else hideMatchingProtips();
  }

  function scheduleRefresh() {
    if (scheduled || !enabled) return;
    scheduled = true;
    queueMicrotask(refresh);
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    const inboxStyle = document.getElementById(INBOX_PROTIP_STYLE_ID);
    if (enabled) {
      if (!inboxStyle) {
        const style = document.createElement('style');
        style.id = INBOX_PROTIP_STYLE_ID;
        style.textContent = `.js-notifications-list-protip, [${INBOX_PROTIP_ATTRIBUTE}] { display: none !important; }`;
        (document.head || document.documentElement).append(style);
      }
      scheduleRefresh();
      return;
    }
    inboxStyle?.remove();
    for (const tip of document.querySelectorAll(`[${INBOX_PROTIP_ATTRIBUTE}]`)) {
      tip.removeAttribute(INBOX_PROTIP_ATTRIBUTE);
    }
    for (const tip of hiddenTips) tip.hidden = false;
    hiddenTips.clear();
  }

  new MutationObserver(scheduleRefresh).observe(document.documentElement || document, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  document.addEventListener('turbo:load', scheduleRefresh);
  document.addEventListener('pjax:end', scheduleRefresh);

  chrome.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[SETTING]) setEnabled(changes[SETTING].newValue);
  });

  const settings = await chrome.storage.local.get({ [SETTING]: false });
  setEnabled(settings[SETTING]);
})();
