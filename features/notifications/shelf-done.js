(() => {
  'use strict';

  const ARCHIVE_PATH = '/notifications/beta/archive';
  const ARCHIVE_FORM_SELECTOR = `form[action="${ARCHIVE_PATH}"][method="post"]`;
  const SHELF_FORM_SELECTOR = `#notification-shelf ${ARCHIVE_FORM_SELECTOR}[data-status="archived"][data-redirect-to-inbox-on-submit="true"]`;
  const pending = new Set();

  function archiveFields(form, id) {
    const fields = new FormData(form);
    const ids = fields.getAll('notification_ids[]');
    const token = fields.get('authenticity_token');
    if (ids.length !== 1 || ids[0] !== id || typeof token !== 'string' || !token) return null;

    const body = new FormData();
    body.set('authenticity_token', token);
    body.append('notification_ids[]', id);
    return body;
  }

  async function inboxArchiveFields(inbox, id, signal) {
    const response = await window.fetch(inbox.href, {
      credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      headers: { Accept: 'text/html', 'X-Requested-With': 'XMLHttpRequest' }, signal,
    });
    if (!response.ok) return null;
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    for (const form of page.querySelectorAll(ARCHIVE_FORM_SELECTOR)) {
      const body = archiveFields(form, id);
      if (body) return body;
    }
    return null;
  }

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form.matches?.(SHELF_FORM_SELECTOR)) return;

    const shelf = form.closest('#notification-shelf');
    const id = form.closest('[data-notification-id]')?.dataset.notificationId;
    const shelfBody = id && archiveFields(form, id);
    const currentUrl = window.location.href;
    const inbox = [...shelf.querySelectorAll('a[href]')].map((link) => new URL(link.href))
      .find((url) => url.origin === window.location.origin && url.pathname === '/notifications');
    if (!shelfBody || !inbox) return;

    // GitHub's delegated shelf handler can submit a different notification after navigation.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pending.has(id)) return;

    shelf.querySelector('[data-fractured-shelf-done-error]')?.remove();
    pending.add(id);
    form.setAttribute('aria-busy', 'true');
    try {
      // GitHub can reject the shelf's form even when it contains the right ID.
      // Prefer the matching per-notification form from the current inbox view.
      const signal = AbortSignal.timeout(15_000);
      const body = await inboxArchiveFields(inbox, id, signal).catch(() => null) ?? shelfBody;
      // Run in the page so GitHub's fetch wrapper adds its request metadata.
      const response = await window.fetch(ARCHIVE_PATH, {
        method: 'POST',
        body,
        credentials: 'same-origin',
        redirect: 'manual',
        referrer: inbox.href,
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        signal,
      });
      if (!response.ok) throw new Error('GitHub could not archive the notification');
      if (window.location.href === currentUrl) window.location.assign(inbox.href);
    } catch {
      if (form.isConnected && window.location.href === currentUrl) {
        const error = document.createElement('div');
        error.className = 'flash flash-error';
        error.setAttribute('data-fractured-shelf-done-error', '');
        error.setAttribute('role', 'alert');
        error.textContent = 'Could not mark this notification as done. Try again.';
        shelf.append(error);
      }
    } finally {
      form.removeAttribute('aria-busy');
      pending.delete(id);
    }
  }, { capture: true });
})();
