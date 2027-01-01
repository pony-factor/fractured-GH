(() => {
  "use strict";

  const TRIGGER = 'button[aria-label], button[aria-labelledby], button[title], summary[aria-label], summary[title]';
  const OPTION = '[role="menuitemradio"], [role="radio"], [role="option"], label';
  const MENU = '[role="menu"], [role="listbox"], [role="radiogroup"], details';
  const MERGE_GROUP = '[data-component="ButtonGroup"], .BtnGroup, [role="group"]';
  const labels = {
    merge: /^create a merge commit(?:\s|$)/i,
    squash: /^squash and merge(?:\s|$)/i,
    rebase: /^rebase and merge(?:\s|$)/i,
  };
  let preference = "github";
  let route = "";
  let attempted = false;
  let retriedReplacement = false;
  let pending = null;
  let scheduled = false;
  let pageReady = false;

  function methodFor(text) {
    const normalized = String(text || "").trim().replace(/\s+/g, " ");
    return Object.keys(labels).find(method => labels[method].test(normalized)) || null;
  }

  function visible(element) {
    return Boolean(element?.isConnected && element.getClientRects().length
      && !element.closest('[hidden], [aria-hidden="true"], [inert]'));
  }

  function available(element) {
    return visible(element) && !element.disabled
      && !element.closest('[aria-disabled="true"], [disabled]')
      && !element.querySelector('input:disabled');
  }

  function isTrigger(element) {
    const linkedLabel = element.getAttribute("aria-labelledby")?.trim().split(/\s+/)
      .map(id => element.ownerDocument.getElementById(id)?.textContent)
      .join(" ").trim();
    const label = linkedLabel || element.getAttribute("aria-label") || element.getAttribute("title") || "";
    return /^(?:select|choose|change) (?:a |the )?merge (?:method|strategy)$/i.test(label.trim())
      && !element.closest('dialog, [role="dialog"], [aria-modal="true"]');
  }

  function choiceFor(element) {
    // A generic label is eligible only when it actually owns a radio input.
    if (element.tagName === "LABEL" && !element.querySelector('input[type="radio"]')
      && element.control?.type !== "radio") return null;
    return methodFor(element.getAttribute("aria-label") || element.textContent);
  }

  function menuFor(trigger) {
    const controlled = trigger.getAttribute("aria-controls");
    const explicit = controlled && document.getElementById(controlled);
    if (visible(explicit)) return explicit;
    const details = trigger.closest("details");
    if (details?.open) return details;
    const menus = [...document.querySelectorAll(MENU)].filter(menu =>
      visible(menu) && !menu.closest('dialog, [role="dialog"], [aria-modal="true"]')
      && [...menu.querySelectorAll(OPTION)].some(option => choiceFor(option)));
    const linked = menus.filter(menu => trigger.id && menu.getAttribute("aria-labelledby") === trigger.id);
    if (linked.length === 1) return linked[0];
    // Primer may portal a menu outside the button group; never guess among menus.
    return menus.length === 1 ? menus[0] : null;
  }

  function currentAction(trigger) {
    const group = trigger.closest(MERGE_GROUP) || trigger.parentElement;
    for (const button of group?.querySelectorAll("button") || []) {
      if (button === trigger || !visible(button)) continue;
      const label = button.textContent.trim().replace(/\s+/g, " ");
      if (/^merge pull request$/i.test(label)) return { button, method: "merge" };
      if (/^squash and merge$/i.test(label)) return { button, method: "squash" };
      if (/^rebase and merge$/i.test(label)) return { button, method: "rebase" };
    }
    return null;
  }

  function finish() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  }

  function dismissMenu(trigger) {
    if (trigger.isConnected && menuFor(trigger)) trigger.click();
  }

  function scan() {
    // At document_start the parser can expose controls before their click handlers exist.
    if (!pageReady) return;
    const nextRoute = location.pathname;
    if (route !== nextRoute) {
      finish();
      route = nextRoute;
      attempted = false;
      retriedReplacement = false;
    }
    if (!/^\/[^/]+\/[^/]+\/pull\/\d+(?:\/|$)/.test(route) || !labels[preference]) return;
    if (pending) {
      const { trigger, method } = pending;
      if (!trigger.isConnected) {
        finish();
        // GitHub may replace the merge box after the first activation.
        // Retry only an interrupted automatic attempt, once per page.
        if (!retriedReplacement) {
          retriedReplacement = true;
          attempted = false;
          schedule();
        }
        return;
      }
      const menu = menuFor(trigger);
      if (!menu) return;
      const options = [...menu.querySelectorAll(OPTION)].filter(option =>
        choiceFor(option) === method && available(option));
      // Do not click a confirmation or primary merge button, even if its label matches.
      if (options.length) {
        const option = options[0];
        const selected = option.getAttribute("aria-checked") === "true"
          || option.getAttribute("aria-selected") === "true"
          || option.querySelector('input[type="radio"]:checked');
        finish();
        if (selected) dismissMenu(trigger);
        else option.click();
      }
      return;
    }
    if (attempted) return;
    const trigger = [...document.querySelectorAll(TRIGGER)].find(element =>
      isTrigger(element) && available(element));
    if (!trigger) return;
    const action = currentAction(trigger);
    // Leave the chooser alone while GitHub blocks merging, and retry when the action becomes enabled.
    if (action && !available(action.button)) return;
    attempted = true;
    if (action?.method === preference || menuFor(trigger)) return;
    // Only activate the explicit method chooser, never the actual merge action.
    pending = {
      trigger, method: preference,
      timer: setTimeout(() => {
        finish();
        dismissMenu(trigger);
      }, 1200),
    };
    trigger.click();
    schedule();
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; scan(); });
  }

  function configure(value) {
    const next = labels[value] ? value : "github";
    if (next === preference) return;
    finish();
    preference = next;
    attempted = false;
    retriedReplacement = false;
    schedule();
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { methodFor, isTrigger, choiceFor };
    return;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      pageReady = true;
      schedule();
    }, { once: true });
  } else {
    pageReady = true;
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["aria-expanded", "aria-checked", "aria-disabled", "disabled", "open", "hidden"] });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.defaultMergeMethod) configure(changes.defaultMergeMethod.newValue);
  });
  void chrome.storage.local.get({ defaultMergeMethod: "github" }).then(settings => configure(settings.defaultMergeMethod));
  document.addEventListener("click", event => {
    if (!pending || !event.isTrusted || route !== location.pathname) return;
    const clicked = event.target?.closest?.(TRIGGER);
    const menu = menuFor(pending.trigger);
    if ((clicked && isTrigger(clicked)) || menu?.contains(event.target)) finish();
  }, true);
  document.addEventListener("turbo:load", schedule);
  document.addEventListener("pjax:end", schedule);
  window.addEventListener("popstate", schedule);
})();
