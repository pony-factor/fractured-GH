(() => {
  'use strict';

  const MARKER = 'data-fractured-bot-profile';
  const CARD_ID = 'fractured-bot-hovercard';
  const CANDIDATES = `a[href*="[bot]" i], a[href*="%5bbot%5d" i], a[${MARKER}]`;
  const BOT_LOGIN = /^([a-z\d][a-z\d-]*)\[bot\]$/i;
  const COMMIT_AUTHOR_PAGE = /^(\/[^/]+\/[^/]+)(?:\/pull\/\d+\/changes\/[a-f\d]+|\/commits(?:\/.+)?)?\/?$/i;
  const AVATARS = 'img[alt$="[bot]" i]';
  let card;
  let activeTrigger;
  let closeTimer;
  let scheduled = false;

  function botSlug(link) {
    try {
      const url = new URL(link.getAttribute('href'), location.origin);
      if (url.origin !== location.origin) return '';
      const pathname = decodeURIComponent(url.pathname);
      const bot = pathname.slice(1).replace(/\/$/, '').match(BOT_LOGIN);
      if (bot) return bot[1];
      const saved = link.getAttribute(MARKER);
      return saved && pathname === '/apps/' + saved ? saved : '';
    } catch {
      return '';
    }
  }

  function commitAuthorSlug(trigger) {
    const repo = location.pathname.match(COMMIT_AUTHOR_PAGE)?.[1];
    if (!repo) return '';
    if (trigger.matches(AVATARS)) return trigger.getAttribute('alt').match(BOT_LOGIN)?.[1] || '';
    try {
      const url = new URL(trigger.getAttribute('href'), location.origin);
      if (url.origin !== location.origin || url.pathname !== repo + '/commits') return '';
      return url.searchParams.get('author')?.match(BOT_LOGIN)?.[1] || '';
    } catch {
      return '';
    }
  }

  function repair(link) {
    const slug = botSlug(link);
    if (!slug) {
      link.removeAttribute(MARKER);
      return '';
    }
    // GitHub's contributor list treats app bots as users, but those profile
    // pages and user hovercard endpoints return 404. Keep the app identity.
    if (link.getAttribute(MARKER) !== slug) link.setAttribute(MARKER, slug);
    const href = '/apps/' + slug;
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    for (const attribute of ['data-hovercard-url', 'data-hovercard-type']) {
      if (link.hasAttribute(attribute)) link.removeAttribute(attribute);
    }
    return slug;
  }

  function close() {
    clearTimeout(closeTimer);
    if (card) card.hidePopover();
    activeTrigger = null;
  }

  function ensureCard() {
    if (card) return;
    const style = document.createElement('style');
    style.textContent = `
      #${CARD_ID} {
        position: fixed; inset: auto; margin: 0; box-sizing: border-box;
        width: 300px; max-width: calc(100vw - 16px); padding: 16px;
        color: var(--fgColor-default, #1f2328);
        background: var(--bgColor-default, #fff);
        border: 1px solid var(--borderColor-default, #d1d9e0);
        border-radius: 8px; box-shadow: 0 8px 24px #0003;
      }
      #${CARD_ID} a { display: flex; align-items: center; gap: 12px; }
      #${CARD_ID} img { width: 48px; height: 48px; border-radius: 6px; }
      #${CARD_ID} p { margin: 12px 0 0; color: var(--fgColor-muted, #59636e); }
    `;
    card = document.createElement('div');
    card.id = CARD_ID;
    card.setAttribute('popover', 'manual');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Bot profile');
    document.documentElement.append(style, card);
    card.addEventListener('pointerenter', () => clearTimeout(closeTimer));
    card.addEventListener('pointerleave', leave);
    card.addEventListener('focusout', leave);
  }

  function open(trigger, slug, commitAuthor) {
    clearTimeout(closeTimer);
    ensureCard();
    if (activeTrigger === trigger && card.matches(':popover-open')) return;
    const profile = document.createElement('a');
    profile.href = '/apps/' + slug;
    const avatar = commitAuthor
      ? document.querySelector(`img[alt="${slug}[bot]" i]`)
      : trigger.querySelector('img') || trigger.closest('li')?.querySelector('img');
    if (avatar) {
      const image = document.createElement('img');
      image.src = avatar.src;
      image.alt = '';
      profile.append(image);
    }
    const name = document.createElement('strong');
    name.textContent = slug + '[bot]';
    profile.append(name);
    const description = document.createElement('p');
    description.textContent = 'GitHub App · View app profile';
    card.replaceChildren(profile, description);
    activeTrigger = trigger;
    card.showPopover();
    const rect = trigger.getBoundingClientRect();
    card.style.left = Math.max(8, Math.min(rect.left, innerWidth - card.offsetWidth - 8)) + 'px';
    const below = rect.bottom + 8;
    card.style.top = Math.max(8, below + card.offsetHeight <= innerHeight
      ? below : rect.top - card.offsetHeight - 8) + 'px';
  }

  function enter(event) {
    const link = event.target.closest?.('a[href]');
    if (event.target.closest?.('#' + CARD_ID)) return;
    const slug = link && repair(link);
    if (slug) {
      open(link, slug, false);
      return;
    }
    const trigger = event.target.closest?.(AVATARS) || link;
    const author = trigger && commitAuthorSlug(trigger);
    if (author) open(trigger, author, true);
  }

  function leave(event) {
    const next = event.relatedTarget;
    if (next && (activeTrigger?.contains(next) || card?.contains(next))) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(close, 150);
  }

  function scan() {
    scheduled = false;
    document.querySelectorAll(CANDIDATES).forEach(repair);
    if (activeTrigger && (!activeTrigger.isConnected ||
        !(botSlug(activeTrigger) || commitAuthorSlug(activeTrigger)))) close();
  }

  document.addEventListener('pointerover', enter, true);
  document.addEventListener('focusin', enter, true);
  document.addEventListener('pointerout', (event) => {
    if (activeTrigger?.contains(event.target)) leave(event);
  }, true);
  document.addEventListener('focusout', (event) => {
    if (activeTrigger?.contains(event.target)) leave(event);
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  addEventListener('scroll', close, true);
  addEventListener('resize', close);
  new MutationObserver(() => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(scan);
    }
  }).observe(document, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['href', 'alt', 'data-hovercard-url', 'data-hovercard-type'],
  });
  scan();
})();
