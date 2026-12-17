(() => {
  'use strict';

  const SETTING = 'readyToMergeLabel';
  const DEFAULT_LABEL = 'Ready to flip';
  const ORIGINALS = new Set(['Ready to merge', 'Able to merge']);
  const DESCRIPTION = /All requirements are met\s*[-–—]\s*merge the pull request\.?/;
  const SELECTOR = 'h2, h3, h4, strong, span, div, p';
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const isOverview = path => /^\/[^/]+\/[^/]+\/pull\/\d+\/?$/.test(path);
  const label = value => typeof value === 'string' ? value.trim().slice(0, 100) : '';

  function isStatusHeading(element) {
    if (!element || element.closest('button, a, [role="button"], [contenteditable], .timeline-comment, [data-testid="comment-body"]')) return false;
    // The preview labels the native merge action region directly. The
    // subtitle can change without changing the heading or merge state.
    const region = element.closest('[aria-label="Recommended action"], [data-testid="merge-box"], #mergebox');
    if (region) return true;
    const labelled = element.closest('[aria-labelledby]');
    const labelId = labelled?.getAttribute?.('aria-labelledby');
    if (labelId && normalize(element.ownerDocument.getElementById(labelId)?.textContent) === 'Recommended action') {
      return true;
    }
    // Require the accompanying ready-state description, rather than matching
    // arbitrary conversation text or the merge button.
    let parent = element.parentElement;
    for (let depth = 0; parent && depth < 4; depth++, parent = parent.parentElement) {
      if (DESCRIPTION.test(normalize(parent.textContent))) return true;
      if (parent.matches('main, body, [role="main"]')) break;
    }
    return false;
  }

  function refresh(document, pathname, value, replacements) {
    const custom = isOverview(pathname) ? label(value) : '';
    for (const [node, entry] of replacements) {
      if (node.nodeValue !== entry.applied) {
        replacements.delete(node);
      } else if (!node.isConnected || !custom || !isStatusHeading(node.parentElement)) {
        node.nodeValue = entry.original;
        replacements.delete(node);
      } else if (custom !== entry.label) {
        entry.label = custom;
        entry.applied = entry.original.replace(entry.literal, () => custom);
        node.nodeValue = entry.applied;
      }
    }
    if (!custom) return;
    for (const element of document.querySelectorAll(SELECTOR)) {
      const literal = normalize(element.textContent);
      if (!ORIGINALS.has(literal) || literal === custom || !isStatusHeading(element)) continue;
      for (const node of element.childNodes) {
        if (node.nodeType !== 3 || normalize(node.nodeValue) !== literal || replacements.has(node)) continue;
        const original = node.nodeValue;
        const applied = original.replace(literal, () => custom);
        replacements.set(node, { original, applied, literal, label: custom });
        node.nodeValue = applied;
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { refresh };
    return;
  }

  const replacements = new Map();
  let value = '';
  let queued = false;
  function scheduleRefresh() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      refresh(document, location.pathname, value, replacements);
    });
  }

  new MutationObserver(scheduleRefresh).observe(document, {
    childList: true, characterData: true, subtree: true,
  });
  document.addEventListener('turbo:load', scheduleRefresh);
  document.addEventListener('pjax:end', scheduleRefresh);
  window.addEventListener('popstate', scheduleRefresh);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(SETTING in changes)) return;
    value = changes[SETTING].newValue ?? DEFAULT_LABEL;
    scheduleRefresh();
  });
  void chrome.storage.local.get({ [SETTING]: DEFAULT_LABEL }).then(settings => {
    value = settings[SETTING];
    scheduleRefresh();
  });
})();
