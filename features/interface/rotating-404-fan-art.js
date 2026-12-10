(() => {
  'use strict';

  const KEY = 'rotate404FanArtEnabled';
  const PANEL_ID = 'fractured-404-fan-art';
  const NEXT_ROW_ID = 'fractured-404-next-art';
  const STYLE_ID = 'fractured-404-fan-art-style';
  const REPLACED = 'data-fractured-original-404-hidden';
  const STATIC_404_ART = 'main img[data-static-error-asset="404-illustration"]';
  const ROTATION_MS = 90000;
  let enabled = false;
  let settingsLoaded = false;
  let timer = null;
  let refreshQueued = false;
  let generation = 0;
  let lastArtId = null;
  let loading = false;
  let unavailable = false;
  let currentPageUrl = location.href;
  let stopped = false;

  function contextInvalidated(error) {
    return /extension context invalidated/i.test(error?.message || String(error));
  }

  function contextAvailable() {
    return Boolean(chrome.runtime?.id);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    enabled = false;
    observer.disconnect();
    document.removeEventListener('turbo:load', scheduleRefresh);
    document.removeEventListener('pjax:end', scheduleRefresh);
    window.removeEventListener('popstate', scheduleRefresh);
    document.removeEventListener('visibilitychange', onVisibilityChanged);
    // Chrome may already have discarded the extension event listeners.
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch (error) {
      if (contextAvailable() && !contextInvalidated(error)) throw error;
    }
    cleanup();
    document.getElementById(STYLE_ID)?.remove();
    document.documentElement?.removeAttribute('data-fractured-404-art-disabled');
  }

  function checkContext() {
    if (stopped) return false;
    if (contextAvailable()) return true;
    stop();
    return false;
  }

  function is404Page() {
    if (document.querySelector(STATIC_404_ART + ', #parallax_wrapper, .container-404, .error-404, .illustration-404')) {
      return true;
    }
    return /(?:404|page not found)/i.test(document.title)
      && /find code, projects, and people on github/i.test(document.body?.textContent || '');
  }

  function originalArtwork() {
    // Hide the full hero so its separate background goes away with the illustration.
    const staticHero = document.querySelector(STATIC_404_ART)?.closest('main > div.position-relative');
    if (staticHero) return staticHero;

    return document.querySelector(
      '#parallax_wrapper, .illustration-404, .container-404 #parallax, .error-404 #parallax'
    ) || [...document.querySelectorAll('img[src]')].find(image =>
      /\/(?:404|parallax)(?:[/.?-]|$)/i.test(image.getAttribute('src') || '')
      && image.closest('main, #parallax_wrapper, .container-404')
    ) || null;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '[' + REPLACED + '] { display: none !important; }',
      'body:has(#' + PANEL_ID + ') form:has(#not-found-search) { display: none !important; }',
      '#' + PANEL_ID + ' { box-sizing: border-box; width: 100%; max-width: 1040px; padding: 32px 24px; margin: 0 auto 14px; text-align: center; }',
      '#' + PANEL_ID + ' h1 { margin: 0 0 20px; font-size: clamp(34px, 6vw, 64px); line-height: 1.1; }',
      '#' + PANEL_ID + ' .fractured-404-image { max-width: 100%; width: auto; height: auto; max-height: 500px; object-fit: contain; border-radius: 18px; }',
      '#' + PANEL_ID + ' .fractured-404-credits { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px 12px; margin: 18px auto 0; font-size: 12px; color: var(--fgColor-muted, #6e7781); }',
      '#' + PANEL_ID + ' .fractured-404-credits a { color: var(--fgColor-accent, #0969da); }',
      '#' + PANEL_ID + ' button, #' + NEXT_ROW_ID + ' button { color: var(--fgColor-default, inherit); background: transparent; border: 1px solid var(--borderColor-default, #8c959f); border-radius: 6px; padding: 4px 10px; cursor: pointer; }',
      '@media (prefers-reduced-motion: reduce) { #' + PANEL_ID + ' * { transition: none !important; animation: none !important; } }',
    ].join('\n');
    (document.head || document.documentElement).append(style);
  }

  function cleanup() {
    generation++;
    loading = false;
    unavailable = false;
    if (timer !== null) clearInterval(timer);
    timer = null;
    document.getElementById(PANEL_ID)?.remove();
    document.getElementById(NEXT_ROW_ID)?.remove();
    document.querySelectorAll('[' + REPLACED + ']').forEach(node => node.removeAttribute(REPLACED));
  }

  function makeLink(href, text) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = text;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  async function rotate() {
    if (!checkContext() || !enabled || !is404Page() || loading || unavailable) return;
    const original = originalArtwork();
    if (!original || !original.isConnected) return;
    loading = true;
    const currentGeneration = generation;
    try {
      const art = await chrome.runtime.sendMessage({
        type: 'fractured:load-404-fan-art',
        excludeId: lastArtId,
      });
      if (!checkContext()) return;
      if (!art?.ok) throw new Error(art?.error || 'Artwork unavailable');
      if (!enabled || !is404Page() || currentGeneration !== generation || !original.isConnected) return;
      const image = new Image();
      image.className = 'fractured-404-image';
      image.alt = 'My Little Pony fan artwork by ' + art.artist;
      image.decoding = 'async';
      image.src = art.imageDataUrl;
      await image.decode();
      if (!checkContext()) return;
      if (!enabled || !is404Page() || currentGeneration !== generation || !original.isConnected) return;
      let panel = document.getElementById(PANEL_ID);
      if (!panel) {
        panel = document.createElement('section');
        panel.id = PANEL_ID;
        panel.setAttribute('aria-label', '404 fan artwork');
      }
      const heading = document.createElement('h1');
      heading.textContent = '404';
      const credits = document.createElement('div');
      credits.className = 'fractured-404-credits';
      const author = document.createElement('span');
      author.textContent = 'Artwork by ' + art.artist;
      credits.append(author, makeLink(art.postUrl, 'Artwork and credit'));
      if (art.sourceUrl) credits.append(makeLink(art.sourceUrl, 'Original source'));
      const next = document.createElement('button');
      next.type = 'button';
      next.textContent = 'Another artwork';
      next.addEventListener('click', () => {
        unavailable = false;
        void rotate();
      });
      const supportRow = document.querySelector('main a[href*="support.github.com"][href*="tags=dotcom-404"]')?.parentElement;
      if (supportRow?.querySelector('a[href^="https://githubstatus.com"]')
        && supportRow.querySelector('a[href="https://x.com/githubstatus"]')) {
        let nextRow = document.getElementById(NEXT_ROW_ID);
        if (!nextRow) {
          nextRow = document.createElement('div');
          nextRow.id = NEXT_ROW_ID;
          nextRow.className = supportRow.className;
          supportRow.before(nextRow);
          supportRow.setAttribute(REPLACED, '');
        }
        nextRow.replaceChildren(next);
      } else {
        credits.append(next);
      }
      panel.replaceChildren(heading, image, credits);
      original.before(panel);
      original.setAttribute(REPLACED, '');
      lastArtId = art.id;
      ensureStyle();
      if (timer === null) {
        timer = setInterval(() => {
          if (checkContext() && document.visibilityState === 'visible') void rotate();
        }, ROTATION_MS);
      }
    } catch (error) {
      if (contextInvalidated(error) || !contextAvailable()) {
        stop();
        return;
      }
      if (currentGeneration !== generation || !original.isConnected) return;
      if (!document.getElementById(PANEL_ID)) unavailable = true;
      console.warn('[Fractured GitHub] 404 fan art unavailable:', error);
    } finally {
      if (currentGeneration === generation) loading = false;
    }
  }

  function refresh() {
    refreshQueued = false;
    if (!checkContext()) return;
    document.documentElement?.toggleAttribute('data-fractured-404-art-disabled', settingsLoaded && !enabled);
    if (currentPageUrl !== location.href) {
      currentPageUrl = location.href;
      cleanup();
    }
    if (!enabled || !is404Page()) {
      if (timer !== null || document.getElementById(PANEL_ID) || unavailable) cleanup();
      return;
    }
    if (document.getElementById(PANEL_ID)) return;
    void rotate();
  }

  function scheduleRefresh() {
    if (stopped || refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(refresh);
  }

  function onStorageChanged(changes, area) {
    if (!checkContext() || area !== 'local' || !changes[KEY]) return;
    updateEnabled(changes[KEY].newValue ?? true);
  }

  function onVisibilityChanged() {
    if (checkContext() && document.visibilityState === 'visible') scheduleRefresh();
  }

  function updateEnabled(value) {
    if (!checkContext()) return;
    settingsLoaded = true;
    enabled = Boolean(value);
    if (!enabled) cleanup();
    scheduleRefresh();
  }

  const observer = new MutationObserver(scheduleRefresh);
  if (!checkContext()) return;
  document.addEventListener('turbo:load', scheduleRefresh);
  document.addEventListener('pjax:end', scheduleRefresh);
  window.addEventListener('popstate', scheduleRefresh);
  document.addEventListener('visibilitychange', onVisibilityChanged);
  observer.observe(document, { childList: true, subtree: true });

  function settingsFailed(error) {
    if (contextInvalidated(error) || !contextAvailable()) stop();
    else updateEnabled(false);
  }

  try {
    chrome.storage.onChanged.addListener(onStorageChanged);
    void chrome.storage.local.get({ [KEY]: true }).then(values => {
      updateEnabled(values[KEY]);
    }, settingsFailed);
  } catch (error) {
    settingsFailed(error);
  }
})();
