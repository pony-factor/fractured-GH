(() => {
  'use strict';

  const ENABLED_KEY = 'ownerAvatarHeaderEnabled';
  const STYLE_ID = 'fractured-owner-avatar-header-style';
  const LOGO_ATTRIBUTE = 'data-fractured-owner-logo';
  const BRAND_ATTRIBUTE = 'data-fractured-brand-logo';
  const AVATAR_ATTRIBUTE = 'data-fractured-owner-avatar';
  const HIDDEN_ATTRIBUTE = 'data-fractured-owner-heading-hidden';
  const ORIGINAL_HREF_ATTRIBUTE = 'data-fractured-owner-logo-original-href';
  const ORIGINAL_LABEL_ATTRIBUTE = 'data-fractured-owner-logo-original-label';

  let enabled = false;
  let currentOwner = '';
  let observer = null;
  let refreshQueued = false;
  let failedAvatarOwner = '';
  let failedBrandLogo = false;
  let stopped = false;
  let brandImageUrl = '';

  function normalizeText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function pageOwner() {
    // Resolve account and organization routes from the URL, but only treat a
    // two-segment path as a repository when its metadata matches that route.
    const parts = location.pathname.split("/").filter(Boolean);
    if (!parts.length) return null;
    // Preserve the branded fallback on missing profiles, repositories, and 404 pages.
    if (document.querySelector("#parallax_wrapper, .container-404, .error-404")
      || /(?:404|page not found)/i.test(document.title)) return null;

    const root = parts[0].toLowerCase();
    const organizationRoute = (root === "orgs" && parts.length >= 2)
      || (root === "organizations" && parts.length >= 3
        && parts[1].toLowerCase() !== "new");
    const userProjectsRoute = root === "users" && parts.length >= 3
      && parts[2].toLowerCase() === "projects";
    const reservedRoots = new Set([
      "about", "account", "apps", "codespaces", "collections", "dashboard",
      "enterprise", "events", "explore", "features", "issues", "login",
      "marketplace", "new", "notifications", "organizations", "orgs",
      "pricing", "pulls", "search", "security", "sessions", "settings",
      "signup", "site", "sponsors", "stars", "topics", "trending", "users",
    ]);
    if (!organizationRoute && !userProjectsRoute && reservedRoots.has(root)) return null;

    try {
      const owner = decodeURIComponent(organizationRoute || userProjectsRoute ? parts[1] : parts[0]);
      if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner)) return null;
      if (organizationRoute || userProjectsRoute || parts.length === 1) {
        return { owner, repository: false };
      }

      const repo = decodeURIComponent(parts[1]);
      const nwo = document.querySelector('meta[name="octolytics-dimension-repository_nwo"]')
        ?.getAttribute("content") || "";
      if (nwo.toLowerCase() === (owner + "/" + repo).toLowerCase()) {
        return { owner, repository: true };
      }

      // Cross-fork comparisons can show the head fork in the breadcrumbs
      // while the page title identifies the base repository.
      if (parts[2]?.toLowerCase() === "compare"
        && document.title.trim().toLowerCase().endsWith(` · ${owner}/${repo}`.toLowerCase())) {
        return { owner, repository: true };
      }

      // Repository settings can omit repository metadata. Use only GitHub's
      // global breadcrumbs, and require both links to match the active route.
      if (parts[2]?.toLowerCase() === "settings" && settingsBreadcrumbsMatch(owner, repo)) {
        return { owner, repository: true };
      }
      return null;
    } catch {
      return null;
    }
  }

  function appHeader() {
    const globalNav = document.querySelector('.GlobalNav, #global-nav');
    if (globalNav) return globalNav;

    return document.querySelector([
      '.AppHeader',
      '[data-component="AppHeader"]',
      '[data-testid="AppHeader"]',
      '#github-header',
      'header[role="banner"]',
    ].join(','));
  }

  function settingsBreadcrumbsMatch(owner, repo) {
    const breadcrumbs = appHeader()?.querySelector(
      '.AppHeader-context, [data-component="Breadcrumbs"], [aria-label="Breadcrumbs"]',
    );
    if (!breadcrumbs) return false;

    const paths = new Set();
    for (const link of breadcrumbs.querySelectorAll('a[href]')) {
      try {
        const url = new URL(link.href, window.location.origin);
        if (url.origin === window.location.origin) {
          paths.add(decodeURIComponent(url.pathname).replace(/\/+$/, '').toLowerCase());
        }
      } catch {
        // Ignore invalid breadcrumb URLs.
      }
    }
    const ownerPath = `/${owner.toLowerCase()}`;
    return paths.has(ownerPath) && paths.has(`${ownerPath}/${repo.toLowerCase()}`);
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      [${LOGO_ATTRIBUTE}] > :not([${AVATAR_ATTRIBUTE}]),
      [${BRAND_ATTRIBUTE}] > :not([${AVATAR_ATTRIBUTE}]) {
        display: none !important;
      }

      /* Match the navigation hit target and hover shape to the square owner avatar. */
      [${LOGO_ATTRIBUTE}],
      [${BRAND_ATTRIBUTE}] {
        width: 28px !important;
        height: 28px !important;
        min-width: 28px !important;
        min-height: 28px !important;
        padding: 0 !important;
        border-radius: 6px !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        box-sizing: border-box !important;
        overflow: hidden !important;
      }

      [${LOGO_ATTRIBUTE}]::before,
      [${LOGO_ATTRIBUTE}]::after,
      [${BRAND_ATTRIBUTE}]::before,
      [${BRAND_ATTRIBUTE}]::after {
        border-radius: inherit !important;
      }

      [${AVATAR_ATTRIBUTE}] {
        width: 28px !important;
        height: 28px !important;
        border-radius: 6px !important;
        display: block !important;
        object-fit: cover !important;
      }

      /* Keep the private-repository lock level with the enlarged repository name. */
      :is(.GlobalNav, #global-nav, .AppHeader, #github-header, header[role="banner"]):has([${LOGO_ATTRIBUTE}])
        :is(.AppHeader-context, [data-component="Breadcrumbs"], nav[aria-label="Breadcrumb"], nav[aria-label="Breadcrumbs"])
        li:has(svg.octicon-lock, svg[data-octicon="lock"]) {
        display: inline-flex !important;
        align-items: center !important;
      }

      :is(.GlobalNav, #global-nav, .AppHeader, #github-header, header[role="banner"]):has([${LOGO_ATTRIBUTE}])
        :is(.AppHeader-context, [data-component="Breadcrumbs"], nav[aria-label="Breadcrumb"], nav[aria-label="Breadcrumbs"])
        :is(svg.octicon-lock, svg[data-octicon="lock"]) {
        width: 16px !important;
        height: 16px !important;
        flex-shrink: 0 !important;
        vertical-align: middle !important;
      }

      [${HIDDEN_ATTRIBUTE}] {
        display: none !important;
      }

      li:has(> [data-component="Breadcrumbs.Item"][${HIDDEN_ATTRIBUTE}]) {
        display: none !important;
      }
    `;

    (document.head || document.documentElement)?.append(style);
  }

  function findGitHubLogo(header) {
    const existing = header.querySelector(`[${LOGO_ATTRIBUTE}], [${BRAND_ATTRIBUTE}]`);
    if (existing instanceof HTMLAnchorElement) return existing;

    const appLogo = header.querySelector([
      'a.AppHeader-logo',
      'a[data-testid="AppHeader-logo"]',
      'a[aria-label="Homepage"][href="/"]',
      'a[aria-label^="Homepage ("][href="/"]',
      'a[href="/"][aria-label*="GitHub" i]',
    ].join(','));
    if (appLogo instanceof HTMLAnchorElement) return appLogo;

    for (const link of header.querySelectorAll('a[href]')) {
      if (
        link.querySelector('.octicon-mark-github')
        || link.querySelector('[data-octicon="mark-github"]')
      ) {
        return link;
      }

      let url;
      try {
        url = new URL(link.href, window.location.origin);
      } catch {
        continue;
      }

      const label = normalizeText(link.getAttribute('aria-label'));
      if (
        url.origin === window.location.origin
        && url.pathname === '/'
        && (label.includes('homepage') || label === 'github')
      ) {
        return link;
      }
    }

    return null;
  }

  function restoreLogo() {
    const logo = document.querySelector(`[${LOGO_ATTRIBUTE}], [${BRAND_ATTRIBUTE}]`);
    if (!(logo instanceof HTMLAnchorElement)) return;

    const originalHref = logo.getAttribute(ORIGINAL_HREF_ATTRIBUTE);
    if (originalHref !== null) logo.setAttribute('href', originalHref);

    const originalLabel = logo.getAttribute(ORIGINAL_LABEL_ATTRIBUTE);
    if (originalLabel === '') logo.removeAttribute('aria-label');
    else if (originalLabel !== null) logo.setAttribute('aria-label', originalLabel);

    logo.querySelector(`[${AVATAR_ATTRIBUTE}]`)?.remove();
    logo.removeAttribute(LOGO_ATTRIBUTE);
    logo.removeAttribute(BRAND_ATTRIBUTE);
    logo.removeAttribute(ORIGINAL_HREF_ATTRIBUTE);
    logo.removeAttribute(ORIGINAL_LABEL_ATTRIBUTE);
  }

  function clearHiddenOwnerNames() {
    for (const element of document.querySelectorAll(`[${HIDDEN_ATTRIBUTE}]`)) {
      element.removeAttribute(HIDDEN_ATTRIBUTE);
    }
  }

  function reset() {
    restoreLogo();
    clearHiddenOwnerNames();
    currentOwner = '';
  }

  function isContextInvalidated(error) {
    return /extension context invalidated/i.test(String(error?.message || error));
  }

  function stopInvalidatedContext() {
    if (stopped) return;
    stopped = true;
    enabled = false;
    observer?.disconnect();
    observer = null;
    document.removeEventListener('turbo:load', queueRefresh);
    document.removeEventListener('pjax:end', queueRefresh);
    window.removeEventListener('popstate', queueRefresh);
    reset();
  }

  function hasActiveContext() {
    if (stopped) return false;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.id) return true;
    } catch (error) {
      if (!isContextInvalidated(error)) throw error;
    }
    stopInvalidatedContext();
    return false;
  }

  function installOwnerAvatar(header, owner) {
    const logo = findGitHubLogo(header);
    if (!(logo instanceof HTMLAnchorElement)) return;

    if (!logo.hasAttribute(ORIGINAL_HREF_ATTRIBUTE)) {
      logo.setAttribute(ORIGINAL_HREF_ATTRIBUTE, logo.getAttribute('href') || '/');
    }
    if (!logo.hasAttribute(ORIGINAL_LABEL_ATTRIBUTE)) {
      logo.setAttribute(ORIGINAL_LABEL_ATTRIBUTE, logo.getAttribute('aria-label') || '');
    }

    if (logo.hasAttribute(BRAND_ATTRIBUTE)) logo.removeAttribute(BRAND_ATTRIBUTE);
    if (logo.getAttribute(LOGO_ATTRIBUTE) !== owner) logo.setAttribute(LOGO_ATTRIBUTE, owner);

    const ownerHref = `/${owner}`;
    if (logo.getAttribute('href') !== ownerHref) logo.setAttribute('href', ownerHref);
    if (logo.getAttribute('aria-label') !== owner) logo.setAttribute('aria-label', owner);

    let avatar = logo.querySelector(`[${AVATAR_ATTRIBUTE}]`);
    if (!(avatar instanceof HTMLImageElement)) {
      avatar = document.createElement('img');
      avatar.setAttribute(AVATAR_ATTRIBUTE, '');
      avatar.alt = '';
      logo.append(avatar);
    }

    const avatarUrl = `https://github.com/${encodeURIComponent(owner)}.png?size=64`;
    if (avatar.src !== avatarUrl) avatar.src = avatarUrl;
    // A removed or inaccessible account may return an HTML 404 for owner.png.
    // Restore the real GitHub logo instead of displaying a broken image.
    avatar.onerror = () => {
      if (!avatar.isConnected) return;
      failedAvatarOwner = owner.toLowerCase();
      reset();
    };
  }

  function installFracturedLogo(header) {
    // Resolve the packaged resource only at startup, never in a navigation callback.
    if (!brandImageUrl) return;

    const logo = findGitHubLogo(header);
    if (!(logo instanceof HTMLAnchorElement)) return;

    if (!logo.hasAttribute(ORIGINAL_HREF_ATTRIBUTE)) {
      logo.setAttribute(ORIGINAL_HREF_ATTRIBUTE, logo.getAttribute('href') || '/');
    }
    if (!logo.hasAttribute(ORIGINAL_LABEL_ATTRIBUTE)) {
      logo.setAttribute(ORIGINAL_LABEL_ATTRIBUTE, logo.getAttribute('aria-label') || '');
    }

    if (logo.hasAttribute(LOGO_ATTRIBUTE)) logo.removeAttribute(LOGO_ATTRIBUTE);
    if (!logo.hasAttribute(BRAND_ATTRIBUTE)) logo.setAttribute(BRAND_ATTRIBUTE, '');

    // Preserve the original homepage link and accessible name outside repositories.
    const homeHref = logo.getAttribute(ORIGINAL_HREF_ATTRIBUTE) || '/';
    if (logo.getAttribute('href') !== homeHref) logo.setAttribute('href', homeHref);
    const homeLabel = logo.getAttribute(ORIGINAL_LABEL_ATTRIBUTE);
    if (homeLabel === '' && logo.hasAttribute('aria-label')) {
      logo.removeAttribute('aria-label');
    } else if (homeLabel !== null && homeLabel !== ''
      && logo.getAttribute('aria-label') !== homeLabel) {
      logo.setAttribute('aria-label', homeLabel);
    }

    let avatar = logo.querySelector(`[${AVATAR_ATTRIBUTE}]`);
    if (!(avatar instanceof HTMLImageElement)) {
      avatar = document.createElement('img');
      avatar.setAttribute(AVATAR_ATTRIBUTE, '');
      avatar.alt = '';
      logo.append(avatar);
    }

    if (avatar.src !== brandImageUrl) avatar.src = brandImageUrl;
    avatar.onerror = () => {
      if (!avatar.isConnected) return;
      failedBrandLogo = true;
      reset();
    };
  }

  function exactOwnerElement(element, ownerKey) {
    return normalizeText(element.textContent) === ownerKey
      || normalizeText(element.getAttribute('aria-label')) === ownerKey;
  }

  function hideOwnerName(header, owner) {
    const ownerKey = normalizeText(owner);
    const ownerPath = `/${owner.toLowerCase()}`;
    const contextSelector = [
      '[data-component="Breadcrumbs.Item"]',
      '.AppHeader-context-item',
      '[data-testid="AppHeader-context-item"]',
      '[class*="AppHeader-context-item"]',
    ].join(',');

    for (const link of header.querySelectorAll('a[href]')) {
      if (link.hasAttribute(LOGO_ATTRIBUTE)) continue;

      let url;
      try {
        url = new URL(link.href, window.location.origin);
      } catch {
        continue;
      }

      if (
        url.origin !== window.location.origin
        || url.pathname.replace(/\/+$/, '').toLowerCase() !== ownerPath
      ) {
        continue;
      }

      const contextItem = link.closest(contextSelector);
      (contextItem || link).setAttribute(HIDDEN_ATTRIBUTE, owner);
    }

    const labels = header.querySelectorAll([
      '.AppHeader-context-item-label',
      '[data-testid="AppHeader-context-item-label"]',
      '[data-component="AppHeader"] [class*="context-item-label" i]',
      '[class*="AppHeader-context"] [class*="label" i]',
    ].join(','));

    for (const label of labels) {
      if (!exactOwnerElement(label, ownerKey)) continue;

      const contextItem = label.closest(contextSelector);
      (contextItem || label).setAttribute(HIDDEN_ATTRIBUTE, owner);
    }
  }

  function refresh() {
    refreshQueued = false;
    if (!hasActiveContext()) return;

    if (!enabled) {
      if (currentOwner || document.querySelector(`[${LOGO_ATTRIBUTE}], [${BRAND_ATTRIBUTE}]`)) reset();
      return;
    }

    const page = pageOwner();
    const owner = page?.owner || "";
    const header = appHeader();

    if (!header) {
      if (currentOwner || document.querySelector(`[${LOGO_ATTRIBUTE}], [${BRAND_ATTRIBUTE}]`)) reset();
      return;
    }

    if (!owner) {
      failedAvatarOwner = '';
      if (currentOwner) reset();
      clearHiddenOwnerNames();
      if (!failedBrandLogo) {
        ensureStyle();
        installFracturedLogo(header);
      }
      return;
    }
    if (failedAvatarOwner === owner.toLowerCase()) return;

    if (currentOwner && currentOwner.toLowerCase() !== owner.toLowerCase()) {
      failedAvatarOwner = '';
      reset();
    }

    ensureStyle();
    currentOwner = owner;
    installOwnerAvatar(header, owner);
    if (page.repository) hideOwnerName(header, owner);
    else clearHiddenOwnerNames();
  }

  function queueRefresh() {
    if (stopped || refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(refresh);
  }

  async function loadSettings() {
    if (!hasActiveContext()) return;
    let settings;
    try {
      settings = await chrome.storage.local.get({
        [ENABLED_KEY]: true,
      });
    } catch (error) {
      if (isContextInvalidated(error)) stopInvalidatedContext();
      else console.warn('Fractured owner avatar settings could not be loaded:', error);
      return;
    }
    if (!hasActiveContext()) return;

    const nextEnabled = Boolean(settings[ENABLED_KEY]);
    if (enabled === nextEnabled) {
      if (enabled) queueRefresh();
      return;
    }

    enabled = nextEnabled;
    if (enabled) queueRefresh();
    else reset();
  }

  if (!hasActiveContext()) return;
  try {
    if (typeof chrome.runtime?.getURL !== 'function') {
      stopInvalidatedContext();
      return;
    }
    brandImageUrl = chrome.runtime.getURL('icons/fractured.png');
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (stopped || areaName !== 'local' || !(ENABLED_KEY in changes)) return;
      void loadSettings();
    });
  } catch (error) {
    if (!isContextInvalidated(error)) throw error;
    stopInvalidatedContext();
    return;
  }

  document.addEventListener('turbo:load', queueRefresh);
  document.addEventListener('pjax:end', queueRefresh);
  window.addEventListener('popstate', queueRefresh);

  function observeDocument() {
    if (!hasActiveContext()) return;
    if (!document.documentElement) {
      window.setTimeout(observeDocument, 50);
      return;
    }

    observer = new MutationObserver(queueRefresh);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['content', 'href', 'aria-label'],
    });

    queueRefresh();
  }

  observeDocument();
  void loadSettings();
})();
