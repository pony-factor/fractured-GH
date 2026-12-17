(() => {
  'use strict';

  const editor = document.getElementById('notification-rule-editor');
  const status = document.getElementById('notification-rule-status');
  if (!editor || !globalThis.fracturedNotificationPolicy) return;
  const sample = {
    version: 1, protectPriority: true,
    rules: [{
      name: 'Build updates', enabled: true, match: 'all', action: 'hide',
      conditions: [{ field: 'title', operator: 'contains', value: 'nightly build' }],
      exceptions: [],
    }],
  };
  void chrome.storage.local.get('notificationRuleDraft').then(config => {
    editor.value = JSON.stringify(config.notificationRuleDraft ?? sample, null, 2);
  }).catch(() => { status.textContent = 'Could not load the saved rules.'; });
  document.getElementById('notification-rule-save').addEventListener('click', async () => {
    try {
      if (editor.value.length > 65_536) throw new TypeError('The draft exceeds the maximum size.');
      const draft = globalThis.fracturedNotificationPolicy.parsePolicy(JSON.parse(editor.value));
      await chrome.storage.local.set({ notificationRuleDraft: draft });
      status.textContent = 'Draft saved. Existing active rules are unchanged. Open the inbox to preview the draft and enable it.';
    } catch (error) { status.textContent = 'Draft was not saved. ' + error.message; }
  });
  document.getElementById('notification-rule-disable').addEventListener('click', async () => {
    try {
      await chrome.storage.local.remove('notificationRuleActive');
      status.textContent = 'Automatic rules are off.';
    } catch { status.textContent = 'Could not turn off rules.'; }
  });
})();
