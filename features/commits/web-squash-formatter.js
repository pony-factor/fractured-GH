(() => {
  "use strict";
  const MARK = "data-fractured-squash-format-button";
  const ACTIONS = "data-fractured-squash-format-actions";
  const CHECK = "data-fractured-squash-format-check";
  const LUDICROUS = "data-fractured-ludicrous-squash";
  const NON_PRIMARY = 'dialog, details-dialog, [role="dialog"], [aria-modal="true"], [role="menu"], [role="menuitemradio"], [role="menuitem"], [role="radiogroup"], [role="radio"], [role="listbox"], [role="option"]';
  const TRAILER = /^Co-authored-by:\s*(.+?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/i;
  const SYNC = /^(?:🔄\s*)?Sync (?:brach|branch) to main(?:\s*\(#\d+\))?$/i;
  const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})/u;
  const selectors = "input:not([type]), input[type=\"text\"], textarea";
  const buttonSelector = 'button, input[type="submit"]';
  const dialogSelector = 'dialog, [role="dialog"], [aria-modal="true"], details-dialog';
  const menuSelector = '[role="menu"], [role="listbox"], [role="radiogroup"], [role="menuitem"], [role="menuitemradio"], [role="radio"], [role="option"]';
  const squashLabel = /^squash and merge$/i;
  const confirmLabel = /^(?:confirm )?squash and merge$/i;
  let settings = { ludicrousMode: false, webSquashFormattingEnabled: false, webSquashOmitEmojiBullets: false,
    webSquashFilterSync: true, webSquashSeparator: "underscores" };
  let pending = false;
  let mergeIntent = null;
  const automaticallyFormatted = new WeakSet();

  function prInfo() {
    const match = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/.exec(location.pathname);
    return match ? { number: Number(match[3]), owner: match[1], repository: match[2] } : null;
  }

  function squashTitle(title, number) {
    const cleaned = String(title).trim().replace(/\s+/g, " ");
    const suffix = " (#" + number + ")";
    return cleaned.endsWith(suffix) ? cleaned : cleaned + suffix;
  }

  function detailLines(lines) {
    const output = [];
    let fence = false;
    for (const raw of lines) {
      const text = raw.trim();
      if (!text) {
        if (output.length && output[output.length - 1]) output.push("");
        continue;
      }
      if (/^\x60{3}/.test(text)) fence = !fence;
      if (fence || /^\x60{3}/.test(text)) {
        output.push("    " + text);
        continue;
      }
      let current = "    ";
      for (const word of text.split(/\s+/)) {
        if (current.trim() && current.length + word.length + 1 > 88) {
          output.push(current);
          current = "    ";
        }
        current += (current.trim() ? " " : "") + word;
      }
      output.push(current);
    }
    while (output[output.length - 1] === "") output.pop();
    return output;
  }

  // Keep human credits ahead of known automated identities, preserving order
  // within both groups and retaining distinct agents with shared email addresses.
  function automatedCredit({ name, email }) {
    return /^(?:Codex|ChatGPT|Copilot|Ollama|Spellchecker|AI Agent)\b|\[bot\]$/i.test(name)
      || /\[bot\]@|(?:^|[+._-])bot@|^noreply@(?:openai|ollama|anthropic)\.com$|^web-flow@/i.test(email);
  }

  function squashBody(original, prefs = {}) {
    const entries = [];
    const credits = [];
    for (const line of String(original || "").replace(/\r\n?/g, "\n").split("\n")) {
      const credit = line.match(TRAILER);
      if (credit) {
        credits.push({ name: credit[1], email: credit[2] });
      } else if (/^(?:__________|---------)$/.test(line.trim())) {
        continue;
      } else if (/^[-*]\s+\S/.test(line)) {
        entries.push({ subject: line.replace(/^[-*]\s+/, "").trim(), body: [] });
      } else if (!line.trim()) {
        if (entries.length) entries[entries.length - 1].body.push("");
      } else if (entries.length) {
        entries[entries.length - 1].body.push(line);
      } else {
        return null;
      }
    }
    if (!entries.length) return null;
    const kept = entries.filter(entry => prefs.webSquashFilterSync === false || !SYNC.test(entry.subject));
    const omitBullets = prefs.webSquashOmitEmojiBullets === true && kept.length > 0
      && kept.every(entry => EMOJI.test(entry.subject));
    const summary = kept.map(entry => {
      const body = detailLines(entry.body);
      return (omitBullets ? "" : "- ") + entry.subject
        + (body.length ? "\n" + body.join("\n") : "");
    }).join(omitBullets ? "\n\n" : "\n");

    const seen = new Set();
    const authors = [];
    for (const item of [...credits.filter(item => !automatedCredit(item)),
      ...credits.filter(automatedCredit)]) {
      const key = (item.name + "<" + item.email + ">").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      authors.push("Co-authored-by: " + item.name + " <" + item.email + ">");
    }
    const separator = { underscores: "__________", hyphens: "---------", none: "" }[
      prefs.webSquashSeparator] ?? "__________";
    return [summary, authors.length ? separator : "", authors.join("\n")].filter(Boolean).join("\n\n");
  }

  function descriptor(field) {
    const labels = field.labels ? [...field.labels].map(label => label.textContent || "") : [];
    return [field.id, field.name, field.getAttribute("aria-label"), field.getAttribute("placeholder"), ...labels]
      .filter(Boolean).join(" ").replace(/[_-]/g, " ").toLowerCase();
  }

  function mergeFields(scope) {
    const fields = [...scope.querySelectorAll(selectors)];
    const title = scope.querySelector("#merge_title_field") || fields.find(field =>
      !/\b(?:description|body|extended|details)\b/.test(descriptor(field))
      && /(?:merge|commit).{0,20}(?:title|subject|message)/.test(descriptor(field)));
    const body = scope.querySelector("#merge_message_field") || fields.find(field =>
      field !== title && /\b(?:message|description|body|extended|details)\b/.test(descriptor(field)));
    return title && body ? { title, body } : null;
  }

  function actionLabel(button) {
    return (button.textContent || button.value || "").trim().replace(/\s+/g, " ");
  }

  function squashAction(scope) {
    return [...scope.querySelectorAll(buttonSelector)].find(button =>
      confirmLabel.test(actionLabel(button)) || /^confirm bypass rules and merge \(squash\)$/i.test(actionLabel(button)));
  }

  function visible(element) {
    return element.isConnected && element.getClientRects().length
      && !element.closest('[hidden], [inert], [aria-hidden="true"]')
      && getComputedStyle(element).visibility === "visible";
  }

  function available(button) {
    return visible(button) && !button.matches(":disabled") && !button.closest('[aria-disabled="true"]');
  }

  function captureSquashClick(event) {
    if (!event.isTrusted) return;
    mergeIntent = null;
    if (!settings.ludicrousMode || event.defaultPrevented || !prInfo()) return;
    const button = event.target.closest?.(buttonSelector);
    if (!button || !squashLabel.test(actionLabel(button)) || !available(button)
      || button.closest(dialogSelector + ", " + menuSelector)) return;
    const existing = [...document.querySelectorAll(buttonSelector)].filter(control =>
      confirmLabel.test(actionLabel(control)) && visible(control));
    mergeIntent = { route: location.pathname, expires: Date.now() + 5000, existing: new Set(existing) };
    schedule();
  }

  function confirmAutomatically(confirm, fields) {
    if (!mergeIntent) return;
    if (mergeIntent.route !== location.pathname || Date.now() >= mergeIntent.expires) {
      mergeIntent = null;
      return;
    }
    if (mergeIntent.existing.has(confirm) || !confirmLabel.test(actionLabel(confirm)) || confirm.closest(menuSelector)
      || !automaticallyFormatted.has(fields.body) || !visible(fields.title) || !visible(fields.body)
      || !available(confirm)) return;
    mergeIntent = null;
    confirm.click();
  }

  function isSquash(scope) {
    return Boolean(squashAction(scope));
  }

  function prTitle(number) {
    // Primer portals the confirmation dialog ahead of the page heading. Its
    // own h1 ("Confirm merge") must never become the commit subject.
    const outsideDialog = element => !element.closest(dialogSelector);
    const element = [...document.querySelectorAll(".js-issue-title, [data-testid=\"issue-title\"], h1 bdi")]
      .find(outsideDialog) || [...document.querySelectorAll("h1")].find(outsideDialog);
    return element ? (element.textContent || "").trim().replace(
      new RegExp("\\s*(?:-\\s*)?#\\s*" + number + "\\s*$"), "").trim() : "";
  }

  function update(field, value) {
    const prototype = field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) setter.call(field, value);
    else field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function apply(scope, status, check) {
    const pr = prInfo();
    const fields = mergeFields(scope);
    const title = pr && prTitle(pr.number);
    if (!pr || !fields || !title || !isSquash(scope)) return;
    const body = squashBody(fields.body.value, settings);
    const subject = squashTitle(title, pr.number);
    if (fields.title.value !== subject) update(fields.title, subject);
    if (body !== null && fields.body.value !== body) update(fields.body, body);
    status.textContent = body === null
      ? "PR title applied. Description preserved because it is not a commit list. Review before confirming the merge."
      : "SweetieBot formatting applied. Review before confirming the merge.";
    check.hidden = false;
    return true;
  }

  function applyAutomatically(scope, fields, status, check) {
    if (!settings.ludicrousMode || automaticallyFormatted.has(fields.body)) return;
    if (apply(scope, status, check)) automaticallyFormatted.add(fields.body);
  }

  function updateLudicrousIcon(confirmations) {
    const enabled = settings.ludicrousMode && Boolean(prInfo());
    for (const button of document.querySelectorAll(enabled ? "button" : "[" + LUDICROUS + "]")) {
      const show = enabled && !confirmations?.has(button)
        && /^squash and merge$/i.test(button.textContent.trim().replace(/\s+/g, " "))
        && !button.closest(NON_PRIMARY);
      button.toggleAttribute(LUDICROUS, show);
    }
  }

  function scan() {
    if (!prInfo()) {
      updateLudicrousIcon();
      return;
    }
    if (!settings.webSquashFormattingEnabled && !settings.ludicrousMode) return;
    const confirmations = new Set();
    const scopes = new Set(document.querySelectorAll("#merge_pull_request_form, form, " + dialogSelector));
    // React merge panels may have no form or dialog ancestor. Find the nearest
    // shared container with both fields and the explicit squash action.
    for (const field of document.querySelectorAll(selectors)) {
      for (let parent = field.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (mergeFields(parent) && isSquash(parent)) { scopes.add(parent); break; }
      }
    }
    for (const scope of scopes) {
      const fields = mergeFields(scope);
      const confirm = squashAction(scope);
      if (!fields || !confirm) continue;
      confirmations.add(confirm);
      const existing = scope.querySelector("[" + MARK + "]");
      if (existing) {
        const status = existing.nextElementSibling;
        const check = existing.querySelector("[" + CHECK + "]");
        if (status?.getAttribute("role") === "status" && check) applyAutomatically(scope, fields, status, check);
        confirmAutomatically(confirm, fields);
        continue;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "Button Button--secondary Button--small";
      button.setAttribute(MARK, "");
      button.textContent = "🪄";
      button.title = "Apply SweetieBot formatting";
      button.setAttribute("aria-label", "Apply SweetieBot formatting");
      const check = document.createElement("span");
      check.setAttribute(CHECK, "");
      check.setAttribute("aria-hidden", "true");
      check.textContent = "✓";
      check.hidden = true;
      check.style.color = "var(--fgColor-success, #1a7f37)";
      check.style.fontSize = "0.75em";
      check.style.marginInlineStart = "3px";
      button.append(check);
      const actions = document.createElement("span");
      actions.setAttribute(ACTIONS, "");
      actions.style.display = "inline-grid";
      actions.style.gridTemplateColumns = "max-content max-content";
      actions.style.alignItems = "center";
      actions.style.gap = "8px";
      actions.style.verticalAlign = "middle";
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.className = "sr-only";
      button.addEventListener("click", () => apply(scope, status, check));
      // Keep block-level buttons together. Intrinsic grid columns also contain
      // GitHub's full-width confirmation button without overflowing into Cancel.
      confirm.insertAdjacentElement("beforebegin", actions);
      actions.append(button, status, confirm);
      applyAutomatically(scope, fields, status, check);
      confirmAutomatically(confirm, fields);
    }
    if (settings.ludicrousMode) updateLudicrousIcon(confirmations);
  }

  function schedule() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => { pending = false; scan(); });
  }

  const observer = new MutationObserver(schedule);
  function configure(next) {
    settings = { ...settings, ...next };
    if (!settings.ludicrousMode) mergeIntent = null;
    observer.disconnect();
    if (!settings.ludicrousMode) updateLudicrousIcon();
    if (!settings.webSquashFormattingEnabled && !settings.ludicrousMode) {
      document.querySelectorAll("[" + MARK + "]").forEach(button => {
        const actions = button.closest("[" + ACTIONS + "]");
        if (button.nextElementSibling?.getAttribute("role") === "status") button.nextElementSibling.remove();
        button.remove();
        if (actions) {
          actions.replaceWith(...actions.childNodes);
        }
      });
      return;
    }
    observer.observe(document, { childList: true, subtree: true, characterData: settings.ludicrousMode,
      attributes: settings.ludicrousMode,
      attributeFilter: settings.ludicrousMode
        ? ["disabled", "aria-disabled", "hidden", "aria-hidden", "inert", "open", "class", "style"] : undefined });
    schedule();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const next = {};
    for (const key of Object.keys(settings)) if (changes[key]) next[key] = changes[key].newValue;
    if (Object.keys(next).length) configure(next);
  });
  void chrome.storage.local.get(settings).then(configure);
  document.addEventListener("click", captureSquashClick, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") mergeIntent = null;
  }, true);
  document.addEventListener("turbo:load", schedule);
  document.addEventListener("pjax:end", schedule);
  window.addEventListener("popstate", schedule);
})();
