(() => {
  'use strict';

  const ID = 'fractured-fix-ci';
  let queued = false;

  function refresh() {
    queued = false;
    const existing = document.getElementById(ID);
    const match = location.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:\/|$)/);
    const title = match && document.querySelector(
      'h1.gh-header-title, #partial-discussion-header h1, '
      + '[data-testid="pull-request-title"], [data-testid="pull-request-header"] h1, main h1',
    );
    if (!title) {
      existing?.remove();
      return;
    }

    const prUrl = 'https://github.com/' + match.slice(1, 3).join('/') + '/pull/' + match[3];
    const chatUrl = new URL('https://chatgpt.com/');
    chatUrl.searchParams.set('q', 'fix ci ' + prUrl);

    const link = existing || document.createElement('a');
    if (!existing) {
      link.id = ID;
      link.className = 'btn btn-sm';
      link.textContent = 'Fix CI';
      link.title = 'Open ChatGPT to fix this pull request’s CI';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.marginInlineStart = '8px';
      link.style.flexShrink = '0';
    }
    if (link.href !== chatUrl.href) link.href = chatUrl.href;
    if (title.nextElementSibling !== link) title.after(link);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    queueMicrotask(refresh);
  }

  new MutationObserver(schedule).observe(document, { childList: true, subtree: true });
  document.addEventListener('turbo:load', schedule);
  document.addEventListener('pjax:end', schedule);
  window.addEventListener('popstate', schedule);
  schedule();
})();
