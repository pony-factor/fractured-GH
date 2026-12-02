(() => {
  'use strict';

  const ARCHIVE_PATH = '/notifications/beta/archive';
  const FORM_SELECTOR = `#notification-shelf form[data-status="archived"][data-redirect-to-inbox-on-submit="true"][action="${ARCHIVE_PATH}"][method="post"]`;
  const pending = new Set();

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form.matches?.(FORM_SELECTOR)) return;

    const shelf = form.closest('#notification-shelf');
    const id = form.closest('[data-notification-id]')?.dataset.notificationId;
    const fields = new FormData(form);
    const ids = fields.getAll('notification_ids[]');
    const token = fields.get('authenticity_token');
    const currentUrl = window.location.href;
    const inbox = [...shelf.querySelectorAll('a[href]')].map((link) => new URL(link.href))
      .find((url) => url.origin === window.location.origin && url.pathname === '/notifications');
    if (!id || ids.length !== 1 || ids[0] !== id || typeof token !== 'string' || !token || !inbox) return;

    // GitHub's delegated shelf handler can submit a different notification after navigation.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pending.has(id)) return;

    const body = new URLSearchParams();
    body.set('authenticity_token', token);
    body.append('notification_ids[]', id);
    shelf.querySelector('[data-fractured-shelf-done-error]')?.remove();
    pending.add(id);
    form.setAttribute('aria-busy', 'true');
    try {
      const response = await window.fetch(ARCHIVE_PATH, {
        method: 'POST',
        body,
        credentials: 'same-origin',
        redirect: 'manual',
        headers: { Accept: 'text/html', 'X-Requested-With': 'XMLHttpRequest' },
        signal: AbortSignal.timeout(15_000),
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
