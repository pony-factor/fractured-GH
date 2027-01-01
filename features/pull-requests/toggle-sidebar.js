(() => {
  'use strict';

  const ENABLE_KEY = 'pullRequestSidebarToggleEnabled';
  const COLLAPSE_KEY = 'pullRequestSidebarCollapsed';
  const ROOT_ATTR = 'data-fractured-pr-sidebar-collapsed';
  const LAYOUT_ATTR = 'data-fractured-pr-sidebar-layout';
  const COLUMN_ATTR = 'data-fractured-pr-sidebar-column';
  const MAIN_ATTR = 'data-fractured-pr-sidebar-main';
  const WIDTH_ATTR = 'data-fractured-pr-sidebar-width';
  const STYLE_ID = 'fractured-pr-sidebar-toggle-style';
  const HOLDER_ID = 'fractured-pr-sidebar-toggle-holder';
  const SIDEBARS = '#partial-discussion-sidebar, [data-testid="pr-sidebar"], .discussion-sidebar, [data-testid="issue-viewer-sidebar"], #overview-status-and-details, [aria-label="Status and details"], [aria-labelledby~="overview-status-and-details"]';
  const PANE = '[data-component="PageLayout.Pane"], [data-component="SplitPageLayout.Pane"], [data-component="SplitPageLayout.Sidebar"], [class*="prc-PageLayout-Pane-"]';
  const CONTENT = '.Layout-main, [data-testid="issue-viewer-main"], #discussion_bucket, .discussion-timeline, [data-component="SplitPageLayout.Content"], [data-component="PageLayout.Content"], [class*="prc-PageLayout-Content-"], [data-telemetry-action="pull_requests.conversation.region"]';
  const CONVERSATION = '[data-telemetry-action="pull_requests.conversation.region"]';
  const CHECKS_CARD = `${CONVERSATION} > [class*="CondensedForYouContainer__"]`;
  const INLINE_ROW = `${CONVERSATION}:has(> #${HOLDER_ID})`;

  let enabled = true;
  let collapsed = false;
  let active = null;
  let observer = null;
  let queued = false;
  let observedPath = '';
  let stopped = false;
  let storageChanges = null;
  let ownedStyle = null;

  function contextInvalidated(error) {
    return /extension context invalidated/i.test(String(error?.message || error));
  }

  function contextAvailable() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime?.id
        && chrome.storage?.local && chrome.storage?.onChanged);
    } catch (error) {
      if (contextInvalidated(error)) return false;
      throw error;
    }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    enabled = false;
    observer?.disconnect();
    observer = null;
    document.removeEventListener('turbo:load', onRouteChange);
    document.removeEventListener('pjax:end', onRouteChange);
    window.removeEventListener('popstate', onRouteChange);
    document.removeEventListener('DOMContentLoaded', onRouteChange);
    clearActive();
    ownedStyle?.remove();
    ownedStyle = null;
    // The saved event object itself may have been invalidated by a reload.
    try {
      storageChanges?.removeListener(onStorageChanged);
    } catch (error) {
      if (!contextInvalidated(error) && contextAvailable()) {
        console.error('Fractured PR sidebar listener cleanup failed:', error);
      }
    }
    storageChanges = null;
  }

  function checkContext() {
    if (stopped) return false;
    if (contextAvailable()) return true;
    stop();
    return false;
  }

  function handleStorageError(error) {
    if (contextInvalidated(error) || !contextAvailable()) stop();
    else console.error('Fractured PR sidebar storage failed:', error);
  }

  function onConversation() {
    return /^\/[^/]+\/[^/]+\/pull\/\d+\/?$/.test(location.pathname);
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    ownedStyle = style;
    style.textContent = [
      '#fractured-pr-sidebar-toggle-holder { display:flex; flex-direction:column; align-items:flex-end; gap:4px; margin:0 0 8px; }',
      `${INLINE_ROW} { display:grid !important; grid-template-columns:minmax(0,1fr) auto; column-gap:8px !important; }`,
      `${INLINE_ROW} > * { grid-column:1 / -1; }`,
      `${CHECKS_CARD}:has(+ #${HOLDER_ID}) { grid-column:1; min-width:0; }`,
      `${INLINE_ROW} > #${HOLDER_ID} { grid-column:2; align-self:center; margin:0; }`,
      '#fractured-pr-sidebar-toggle-holder button { display:inline-flex; align-items:center; justify-content:center; box-sizing:border-box; width:32px; height:32px; padding:6px; border:1px solid var(--borderColor-default,var(--color-border-default,#30363d)); border-radius:6px; background:var(--bgColor-default,var(--color-canvas-default,#0d1117)); color:var(--fgColor-default,var(--color-fg-default,#f0f6fc)); cursor:pointer; }',
      '#fractured-pr-sidebar-toggle-holder button:hover { background:var(--bgColor-muted,var(--color-canvas-subtle,#161b22)); }',
      '#fractured-pr-sidebar-toggle-holder button:focus-visible { outline:2px solid var(--focus-outlineColor,#0969da); outline-offset:2px; }',
      '#fractured-pr-sidebar-toggle-holder svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; }',
      'html[data-fractured-pr-sidebar-collapsed="true"] [data-fractured-pr-sidebar-column] { display:none !important; }',
      'html[data-fractured-pr-sidebar-collapsed="true"] [data-fractured-pr-sidebar-layout] { grid-template-columns:minmax(0,1fr) !important; --Layout-sidebar-width:0px; box-sizing:border-box; width:100%; max-width:75rem !important; margin-inline:auto !important; }',
      'html[data-fractured-pr-sidebar-collapsed="true"] [data-fractured-pr-sidebar-main] { grid-column:1 / -1 !important; flex:1 1 100% !important; width:100% !important; min-width:0 !important; max-width:none !important; }',
      'html[data-fractured-pr-sidebar-collapsed="true"] [data-fractured-pr-sidebar-width], html[data-fractured-pr-sidebar-collapsed="true"] [data-fractured-pr-sidebar-main] :is(#discussion_bucket,.discussion-timeline) { max-width:none !important; width:100% !important; }',
      'html[data-fractured-pr-sidebar-collapsed="true"] [data-fractured-pr-sidebar-main] > [class*="prc-PageLayout-Content-"] { max-width:none !important; width:100% !important; }',
    ].join('\n');
    (document.head || document.documentElement).append(style);
  }

  function findColumns() {
    const sidebars = new Set(document.querySelectorAll(SIDEBARS));
    for (const heading of document.querySelectorAll('h2, h3, [role="heading"]')) {
      if (heading.textContent.trim() !== 'Status and details') continue;
      const pane = heading.closest(PANE);
      if (pane) sidebars.add(pane);
    }
    for (const sidebar of sidebars) {
      if (!sidebar.isConnected) continue;
      let column = sidebar.closest('.Layout-sidebar')
        || sidebar.closest(PANE)
        || sidebar;
      let layout = column.parentElement;
      // A nested preview can put the whole overview inside a PageLayout.Content
      // wrapper. Skip any candidate that also contains the sidebar, then find
      // the actual sibling columns instead of selecting the first match.
      while (layout && layout !== document.body) {
        let sidebarChild = column;
        while (sidebarChild.parentElement && sidebarChild.parentElement !== layout) {
          sidebarChild = sidebarChild.parentElement;
        }
        for (const found of layout.querySelectorAll(CONTENT)) {
          if (column.contains(found) || found.contains(column)) continue;
          const wrapper = found.closest('[data-component="PageLayout.Content"], [data-component="SplitPageLayout.Content"], [class*="prc-PageLayout-Content-"]');
          const main = wrapper && layout.contains(wrapper) && !wrapper.contains(column) ? wrapper : found;
          let mainChild = main;
          while (mainChild.parentElement && mainChild.parentElement !== layout) mainChild = mainChild.parentElement;
          if (mainChild.parentElement !== layout || sidebarChild === mainChild) continue;
          return { layout, main, column: sidebarChild };
        }
        layout = layout.parentElement;
      }
    }
    return null;
  }

  function clearActive() {
    if (!active) return;
    active.layout.removeAttribute(LAYOUT_ATTR);
    active.column.removeAttribute(COLUMN_ATTR);
    active.main.removeAttribute(MAIN_ATTR);
    if (active.wide) active.wide.removeAttribute(WIDTH_ATTR);
    active.holder.remove();
    active = null;
    document.documentElement.removeAttribute(ROOT_ATTR);
  }

  function applyState() {
    if (!active) return;
    if (collapsed) document.documentElement.setAttribute(ROOT_ATTR, 'true');
    else document.documentElement.removeAttribute(ROOT_ATTR);
    const label = collapsed ? 'Show pull request sidebar' : 'Hide pull request sidebar';
    active.button.setAttribute('aria-label', label);
    active.button.setAttribute('title', label);
    active.button.setAttribute('aria-expanded', String(!collapsed));
    active.button.setAttribute('aria-pressed', String(collapsed));
  }

  function createToggle() {
    const holder = document.createElement('div');
    holder.id = HOLDER_ID;
    const button = document.createElement('button');
    button.type = 'button';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    for (const y of [3.5, 8, 12.5]) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.setAttribute('d', 'M2 ' + y + ' H14');
      svg.append(line);
    }
    button.append(svg);
    button.addEventListener('click', async () => {
      if (!checkContext()) return;
      collapsed = !collapsed;
      applyState();
      try {
        await chrome.storage.local.set({ [COLLAPSE_KEY]: collapsed });
        checkContext();
      } catch (error) {
        handleStorageError(error);
      }
    });
    holder.append(button);
    return { holder, button };
  }

  function placeToggle({ main, holder }) {
    const checksCard = main.querySelector(CHECKS_CARD);
    if (checksCard) {
      if (holder.previousElementSibling !== checksCard) checksCard.after(holder);
    } else if (main.firstElementChild !== holder) {
      main.prepend(holder);
    }
  }

  function render() {
    queued = false;
    if (!checkContext()) return;
    if (!enabled || !onConversation()) {
      clearActive();
      return;
    }
    const columns = findColumns();
    if (!columns) {
      clearActive();
      return;
    }
    if (!active || active.layout !== columns.layout
      || active.column !== columns.column || active.main !== columns.main) {
      clearActive();
      ensureStyle();
      const { holder, button } = createToggle();
      const wide = columns.layout.closest('.container-xl, .container-lg, .container-md');
      columns.layout.setAttribute(LAYOUT_ATTR, '');
      columns.column.setAttribute(COLUMN_ATTR, '');
      columns.main.setAttribute(MAIN_ATTR, '');
      if (wide) wide.setAttribute(WIDTH_ATTR, '');
      active = { ...columns, holder, button, wide };
    }
    placeToggle(active);
    applyState();
  }

  function schedule() {
    if (queued || stopped) return;
    queued = true;
    queueMicrotask(render);
  }

  function onRouteChange() {
    if (!checkContext()) return;
    observedPath = location.pathname;
    // React's pushState navigation may not dispatch a Turbo/PJAX event.
    // Observe even when outside a PR, but only schedule work when the route
    // changes or a PR conversation is being rendered.
    if (enabled) {
      if (!observer && document.documentElement) {
        observer = new MutationObserver(() => {
          if (!checkContext()) return;
          if (observedPath !== location.pathname) onRouteChange();
          else if (onConversation()) schedule();
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
    } else {
      if (observer) observer.disconnect();
      observer = null;
    }
    schedule();
  }

  function onStorageChanged(changes, area) {
    if (!checkContext() || area !== 'local') return;
    if (changes[ENABLE_KEY]) enabled = Boolean(changes[ENABLE_KEY].newValue);
    if (changes[COLLAPSE_KEY]) collapsed = Boolean(changes[COLLAPSE_KEY].newValue);
    if (changes[ENABLE_KEY]) onRouteChange();
    else if (changes[COLLAPSE_KEY]) schedule();
  }

  async function start() {
    if (!checkContext()) return;
    try {
      storageChanges = chrome.storage.onChanged;
      storageChanges.addListener(onStorageChanged);
      document.addEventListener('turbo:load', onRouteChange);
      document.addEventListener('pjax:end', onRouteChange);
      window.addEventListener('popstate', onRouteChange);
      document.addEventListener('DOMContentLoaded', onRouteChange, { once: true });
      const settings = await chrome.storage.local.get({
        [ENABLE_KEY]: true,
        [COLLAPSE_KEY]: false,
      });
      if (!checkContext()) return;
      enabled = Boolean(settings[ENABLE_KEY]);
      collapsed = Boolean(settings[COLLAPSE_KEY]);
      onRouteChange();
    } catch (error) {
      handleStorageError(error);
      stop();
    }
  }
  void start();
})();
