(() => {
  'use strict';

  const key = 'hideCommitHashCopy';
  const style = document.createElement('style');
  style.textContent = `
    :is(button, clipboard-copy):is(
      [aria-label="Copy the full SHA" i],
      [aria-label="Copy full SHA" i],
      [aria-label="Copy SHA" i],
      [aria-label="Copy commit SHA" i],
      [aria-label="Copy commit hash" i],
      [title="Copy the full SHA" i],
      [title="Copy SHA" i]
    ) {
      display: none !important;
    }
  `;

  async function update() {
    const settings = await chrome.storage.local.get({ [key]: false });
    if (settings[key]) document.documentElement.append(style);
    else style.remove();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && key in changes) void update();
  });
  void update();
})();
