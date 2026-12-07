(() => {
  'use strict';

  const SETTING_KEY = 'preferDisplayNamesEnabled';
  const ROOT_ATTRIBUTE = 'data-fractured-prefer-display-names';
  const PRIMARY_CLASS = 'fractured-display-name-primary';
  const SECONDARY_CLASS = 'fractured-username-secondary';
  const GENERATED_ATTRIBUTE = 'data-fractured-generated-display-name';
  const SURFACE_SELECTOR = [
    '.js-hovercard-content',
    '[class*="hovercard" i]',
    '[data-testid*="hover-card" i]',
    '[data-testid*="hovercard" i]',
    '[data-test-selector*="hovercard" i]',
    '.Popover-message',
    '#global-user-nav-drawer',
    '[role="dialog"][aria-labelledby="global-nav-user-menu-header"]',
    '[data-testid*="global-user-nav" i]',
    '[data-testid*="user-menu" i]',
    '[data-testid*="account-menu" i]',
    '.AppHeader-user .Overlay',
    '.AppHeader-user .dropdown-menu',
    '[data-testid*="contributor" i]',
    '[class*="contributor" i]',
    '[id*="contributor" i]',
  ].join(',');

  let enabled = false;
  let nicknames = new Map();
  let observer = null;
  let scanScheduled = false;
  const pendingLinks = new WeakSet();
  const pendingMenuLabels = new WeakSet();
  const originalMenuLabels = new Map();
  const originalIdentityRows = new Map();

  function plainText(value) {
    return String(value || '').trim().replace(/\s+/g, ' ');
  }

  function usernameFromLink(link) {
    if (!(link instanceof HTMLAnchorElement)) return '';
    try {
      const url = new URL(link.getAttribute('href') || '', location.origin);
      if (url.origin !== location.origin) return '';
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length !== 1) return '';
      const username = decodeURIComponent(parts[0]);
      return /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(username) ? username : '';
    } catch {
      return '';
    }
  }

  function isUsernameLabel(element, username) {
    return plainText(element.textContent).replace(/^@/, '').toLowerCase() === username.toLowerCase();
  }

  function isContributorRoute() {
    return /^\/[^/]+\/[^/]+\/graphs\/contributors(?:\/|$)/.test(location.pathname);
  }

  function isMenuSurface(surface) {
    return surface.matches([
      '#global-user-nav-drawer',
      '[role="dialog"][aria-labelledby="global-nav-user-menu-header"]',
      '[data-testid*="global-user-nav" i]',
      '[data-testid*="user-menu" i]',
      '[data-testid*="account-menu" i]',
      '.AppHeader-user .Overlay',
      '.AppHeader-user .dropdown-menu',
    ].join(','));
  }


  // A commit-signature popover contains verified signer details, not a profile
  // hovercard. Leave that attribution and its cryptographic evidence intact.
  function isVerifiedSignaturePopover(element) {
    const popover = element?.closest?.('.Popover-message');
    return Boolean(popover
      && /\b(?:this commit was signed|verified signature|(?:gpg|ssh) key id|vigilant mode)\b/i
        .test(popover.textContent || ''));
  }

  function fetchedDisplayName(username) {
    return globalThis.FracturedProfileNameCache.getDisplayName(username);
  }

  function existingDisplayName(scope, name, handle) {
    const expected = plainText(name).toLowerCase();
    if (!expected) return null;

    // Find the smallest existing element with the matching name, rather than
    // styling a whole card and accidentally enlarging its bio or controls.
    for (const element of scope.querySelectorAll('span, strong, b, a, p, h1, h2, h3, h4, div')) {
      if (element === handle || element.contains(handle) || handle.contains(element)) continue;
      if (plainText(element.textContent).toLowerCase() !== expected) continue;
      if ([...element.children].some((child) => plainText(child.textContent).toLowerCase() === expected)) continue;
      return element;
    }
    return null;
  }

  function styleIdentity(handle, scope, displayName) {
    if (!enabled || !handle.isConnected || !scope.isConnected) return;
    if (!displayName || plainText(displayName) === plainText(handle.textContent)) return;

    let nameElement = existingDisplayName(scope, displayName, handle);
    if (!nameElement) {
      nameElement = document.createElement('span');
      nameElement.setAttribute(GENERATED_ATTRIBUTE, '');
      nameElement.textContent = displayName;
      handle.before(nameElement);
    }
    nameElement.classList.add(PRIMARY_CLASS);
    handle.classList.add(SECONDARY_CLASS);
    // Hovercards put the login and display name in separate sibling links.
    // Move the name's outer label so nicknames nested inside it stay intact.
    if (handle instanceof HTMLAnchorElement) {
      let nameLabel = nameElement;
      while (nameLabel.parentElement && nameLabel.parentElement !== handle.parentElement) {
        nameLabel = nameLabel.parentElement;
      }
      const row = handle.parentElement;
      if (row && nameLabel !== handle && nameLabel.parentElement === row) {
        if (!originalIdentityRows.has(row)) originalIdentityRows.set(row, [...row.childNodes]);
        if (nameLabel.nextElementSibling !== handle) row.insertBefore(nameLabel, handle);
        row.classList.add('fractured-display-name-row');
      }
    }
  }

  async function styleProfileLink(link, scope) {
    const username = usernameFromLink(link);
    if (!username || pendingLinks.has(link) || isVerifiedSignaturePopover(link)) return;
    const handle = isUsernameLabel(link, username) ? link
      : [...link.querySelectorAll('span, strong, b')]
        .find((element) => !element.children.length
          && !element.classList.contains(PRIMARY_CLASS) && isUsernameLabel(element, username));
    if (!handle) return;

    pendingLinks.add(link);
    try {
      const fetchedName = await fetchedDisplayName(username);
      if (!enabled || !link.isConnected || isVerifiedSignaturePopover(link)
        || usernameFromLink(link).toLowerCase() !== username.toLowerCase()) return;
      const nickname = nicknames.get(username.toLowerCase());
      const displayName = nickname || fetchedName;
      if (!displayName) return;
      // If a configured nickname was not rendered yet, fall back to the
      // real visible profile name before inserting a duplicate.
      const identityScope = handle === link ? scope : link;
      if (nickname && !existingDisplayName(identityScope, nickname, handle) && fetchedName
        && existingDisplayName(identityScope, fetchedName, handle)) {
        styleIdentity(handle, identityScope, fetchedName);
      } else {
        styleIdentity(handle, identityScope, displayName);
      }
      if (handle !== link) {
        let nameElement = link.querySelector('.' + PRIMARY_CLASS);
        if (nameElement) {
          while (nameElement.parentElement !== link) nameElement = nameElement.parentElement;
          let usernameElement = handle;
          while (usernameElement.parentElement !== link) usernameElement = usernameElement.parentElement;
          if (nameElement !== usernameElement && link.firstElementChild !== nameElement) {
            if (!originalIdentityRows.has(link)) originalIdentityRows.set(link, [...link.childNodes]);
            link.insertBefore(nameElement, usernameElement);
          }
          link.classList.add('fractured-display-name-row');
        }
      }
    } finally {
      pendingLinks.delete(link);
    }
  }

  function styleAccountMenu(surface) {
    // The current drawer has a two-line identity header without a profile link.
    const currentUsername = document.querySelector('meta[name="user-login"]')?.content;
    if (currentUsername) {
      const handle = [...surface.querySelectorAll('strong, b, span, h1, h2, h3, div')]
        .find((element) => !element.children.length
          && !element.classList.contains(PRIMARY_CLASS)
          && !element.classList.contains(SECONDARY_CLASS)
          && !/^signed in as\s/i.test(plainText(element.parentElement?.textContent))
          && isUsernameLabel(element, currentUsername));
      if (handle && !pendingMenuLabels.has(handle)) {
        pendingMenuLabels.add(handle);
        void fetchedDisplayName(currentUsername).then((name) => {
          const displayName = nicknames.get(currentUsername.toLowerCase()) || name;
          if (!enabled || !handle.isConnected || !surface.isConnected || !displayName) return;

          let secondary = null;
          for (let scope = handle.parentElement; scope; scope = scope.parentElement) {
            secondary = existingDisplayName(scope, name, handle);
            if (secondary || scope === surface) break;
          }
          if (secondary) {
            originalMenuLabels.set(secondary, [...secondary.childNodes]);
          } else {
            secondary = document.createElement('span');
            secondary.setAttribute(GENERATED_ATTRIBUTE, '');
            handle.after(secondary);
          }
          originalMenuLabels.set(handle, [...handle.childNodes]);
          handle.textContent = displayName;
          secondary.textContent = currentUsername;
          handle.classList.add(PRIMARY_CLASS);
          secondary.classList.add(SECONDARY_CLASS);
        }).finally(() => pendingMenuLabels.delete(handle));
      }
    }

    // GitHub's "Signed in as <username>" menu header may have no profile link.
    const lines = [...surface.querySelectorAll('li, p, div, span')]
      .filter((item) => {
        const text = plainText(item.textContent);
        return /^signed in as\s+@?[a-z\d-]+$/i.test(text) && text.length < 90;
      })
      .sort((a, b) => plainText(a.textContent).length - plainText(b.textContent).length);

    const line = lines[0];
    if (!line) return;
    const match = plainText(line.textContent).match(/^signed in as\s+@?([a-z\d-]+)$/i);
    const username = match?.[1];
    if (!username) return;

    const handle = [...line.querySelectorAll('strong, b, span, a')]
      .find((element) => isUsernameLabel(element, username)) || line;
    const scope = line.parentElement || line;

    void fetchedDisplayName(username).then((name) => {
      if (!enabled || !line.isConnected) return;
      styleIdentity(handle, scope, nicknames.get(username.toLowerCase()) || name);
    });
  }

  function pruneDetachedElements() {
    for (const originals of [originalMenuLabels, originalIdentityRows]) {
      for (const element of originals.keys()) {
        if (!element.isConnected) originals.delete(element);
      }
    }
  }

  function scan() {
    if (!enabled) return;
    pruneDetachedElements();
    // GitHub can replace the root attributes during client-side navigation.
    document.documentElement?.setAttribute(ROOT_ATTRIBUTE, 'true');
    const scopes = [...document.querySelectorAll(SURFACE_SELECTOR)];

    if (isContributorRoute()) {
      scopes.push(document.querySelector('main') || document.body);
    }

    for (const scope of new Set(scopes.filter(Boolean))) {
      if (isMenuSurface(scope)) styleAccountMenu(scope);

      for (const link of scope.querySelectorAll('a[href]')) {
        const username = usernameFromLink(link);
        if (!username) continue;

        const row = isContributorRoute() || /contributor/i.test(scope.className || '')
          ? link.closest('li, tr, .Box-row, [data-testid*="contributor" i]') || link.parentElement?.parentElement || scope
          : scope;
        void styleProfileLink(link, row);
      }
    }
  }

  function scheduleScan() {
    if (!enabled || scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      scan();
    });
  }

  function setEnabled(nextEnabled) {
    enabled = Boolean(nextEnabled);
    if (enabled && !document.documentElement) {
      document.addEventListener('DOMContentLoaded', () => setEnabled(enabled), { once: true });
      return;
    }
    if (enabled) {
      document.documentElement.setAttribute(ROOT_ATTRIBUTE, 'true');
      if (!observer) {
        observer = new MutationObserver(scheduleScan);
        observer.observe(document.documentElement, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
      scheduleScan();
    } else {
      observer?.disconnect();
      observer = null;
      document.documentElement?.removeAttribute(ROOT_ATTRIBUTE);
      pruneDetachedElements();
      for (const [element, nodes] of originalMenuLabels) element.replaceChildren(...nodes);
      originalMenuLabels.clear();
      for (const [element, nodes] of originalIdentityRows) element.replaceChildren(...nodes);
      originalIdentityRows.clear();
      document.querySelectorAll('.fractured-display-name-row').forEach((node) => {
        node.classList.remove('fractured-display-name-row');
      });
      document.querySelectorAll('[' + GENERATED_ATTRIBUTE + ']').forEach((node) => node.remove());
      document.querySelectorAll('.' + PRIMARY_CLASS + ', .' + SECONDARY_CLASS).forEach((node) => {
        node.classList.remove(PRIMARY_CLASS, SECONDARY_CLASS);
      });
    }
  }

  function updateSettings(settings) {
    // Discard generated labels when a nickname changes instead of stacking them.
    if (enabled) setEnabled(false);
    nicknames = new Map(
      (Array.isArray(settings.userNicknames) ? settings.userNicknames : [])
        .filter((entry) => entry && entry.username && entry.nickname)
        .map((entry) => [String(entry.username).toLowerCase(), plainText(entry.nickname)]),
    );
    setEnabled(settings[SETTING_KEY]);
  }

  chrome.storage.local.get({
    [SETTING_KEY]: false,
    userNicknames: [],
  }).then(updateSettings);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !([SETTING_KEY, 'userNicknames'].some((key) => key in changes))) return;
    void chrome.storage.local.get({
      [SETTING_KEY]: false,
      userNicknames: [],
    }).then(updateSettings);
  });

  document.addEventListener('turbo:load', scheduleScan);
  document.addEventListener('pjax:end', scheduleScan);
})();
