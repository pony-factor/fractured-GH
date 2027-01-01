const DEFAULT_MUTED_USERS = [];

const commitTitleEmojisInput = document.getElementById('commit-title-emojis');
const simplifyCommitMessagesInput = document.getElementById('simplify-commit-messages');
const defaultMergeMethodInput = document.getElementById('default-merge-method');
const webSquashFormattingInput = document.getElementById('web-squash-formatting-enabled');
const webSquashOmitEmojiBulletsInput = document.getElementById('web-squash-omit-emoji-bullets');
const webSquashFilterSyncInput = document.getElementById('web-squash-filter-sync');
const webSquashSeparatorInput = document.getElementById('web-squash-separator');
const wrapDiffLinesInput = document.getElementById('wrap-diff-lines');
const fixCiInput = document.getElementById('fix-ci-enabled');
const pullRequestSidebarToggleInput = document.getElementById('pull-request-sidebar-toggle-enabled');
const ludicrousModeInput = document.getElementById('ludicrous-mode');
const spellcheckUseProjectInput = document.getElementById('spellcheck-use-chatgpt-project');
const spellcheckProjectUrlInput = document.getElementById('spellcheck-chatgpt-project-url');
const hideCoauthorOnlyCommitDetailsInput = document.getElementById('hide-coauthor-only-commit-details');

const blockTooltipsInput = document.getElementById('block-tooltips');
const hideCopilotInput = document.getElementById('hide-copilot');
const rotate404FanArtInput = document.getElementById('rotate-404-fan-art');
const hideContributingGuidelinesNoticeInput = document.getElementById('hide-contributing-guidelines-notice');
const hidePullRequestProtipInput = document.getElementById('hide-pull-request-protip');
const hidePullRequestMilestoneInput = document.getElementById('hide-pull-request-milestone');
const hideEmptySidebarSectionsInput = document.getElementById('hide-empty-sidebar-sections');
const hidePullRequestParticipantsInput = document.getElementById('hide-pull-request-participants');
const hidePullRequestMergeStatusInput = document.getElementById('hide-pull-request-merge-status');
const readyToMergeLabelInput = document.getElementById('ready-to-merge-label');
const hidePullRequestCodeButtonInput = document.getElementById('hide-pull-request-code-button');
const hideFooterInput = document.getElementById('hide-footer');
const openCodeInVsCodeWebInput = document.getElementById('open-code-in-vscode-web');
const hideRepositoryTagsShortcutInput = document.getElementById('hide-repository-tags-shortcut');
const hideUnprotectedBranchWarningInput = document.getElementById('hide-unprotected-branch-warning');
const hideRepositoryWatchInput = document.getElementById('hide-repository-watch');
const hideRepositoryStarInput = document.getElementById('hide-repository-star');
const hideRepositoryForkInput = document.getElementById('hide-repository-fork');
const hideRepositoryWatchButtonInput = document.getElementById('hide-repository-watch-button');
const hideRepositoryStarButtonInput = document.getElementById('hide-repository-star-button');
const hideRepositoryForkButtonInput = document.getElementById('hide-repository-fork-button');
const hideRepositoryPinsInput = document.getElementById('hide-repository-pins');
const autoSetupNewForksInput = document.getElementById('auto-setup-new-forks');
const hideRepositoryOverviewNameInput = document.getElementById('hide-repository-overview-name');
const hideMyNavigationLinksInput = document.getElementById('hide-my-navigation-links');
const hideHamburgerMenuInput = document.getElementById('hide-hamburger-menu');
const compactTopRightActionsInput = document.getElementById('compact-top-right-actions');
const hideNotificationsButtonInput = document.getElementById('hide-notifications-button');
const hideSuggestedWorkflowsInput = document.getElementById('hide-suggested-workflows');
const hideRepositoryLanguagesInput = document.getElementById('hide-repository-languages');
const hideCommitHashCopyInput = document.getElementById('hide-commit-hash-copy');
const hideRepositoryInsightsInput = document.getElementById('hide-repository-insights');
const hideRepositoryCustomPropertiesInput = document.getElementById('hide-repository-custom-properties');
const hideReportRepositoryInput = document.getElementById('hide-report-repository');
const hideInboxInput = document.getElementById('hide-inbox-while-busy');
const relativeTimesInput = document.getElementById('relative-times-only');
const ownerAvatarHeaderInput = document.getElementById('owner-avatar-header-enabled');
const organizationInboxesInput = document.getElementById('organization-notification-inboxes-enabled');
const organizationInboxesUnreadOnlyInput = document.getElementById('organization-inboxes-unread-only');
const notificationDotColorInput = document.getElementById('notification-dot-color');
const resetNotificationDotColorButton = document.getElementById('reset-notification-dot-color');
const excludeOrganizationNotificationsInput = document.getElementById('exclude-organization-notifications-from-main-inbox');
const notificationOrganizationsList = document.getElementById('notification-organizations');
const addNotificationOrganizationButton = document.getElementById('add-notification-organization');
const notificationOrganizationTemplate = document.getElementById('notification-organization-template');
const priorityPullRequestsInput = document.getElementById('priority-pull-requests');
const priorityInboxAccountsInput = document.getElementById('priority-inbox-accounts');
const mutedInboxAccountsList = document.getElementById('muted-inbox-accounts');
const deleteMergedInboxBranchesInput = document.getElementById('delete-merged-inbox-branches');
const mergedBranchCleanupAuthorsInput = document.getElementById('merged-branch-cleanup-authors');
const addMutedInboxAccountButton = document.getElementById('add-muted-inbox-account');
const mutedInboxAccountTemplate = document.getElementById('muted-inbox-account-template');
const userNicknamesInput = document.getElementById('user-nicknames-enabled');
const rainbowOwnMentionsInput = document.getElementById('rainbow-own-mentions-enabled');
const preferDisplayNamesInput = document.getElementById('prefer-display-names-enabled');
const conversationFirstNamesInput = document.getElementById('conversation-first-names-enabled');
const userNicknamesList = document.getElementById('user-nicknames');
const userNicknamesSummary = document.getElementById('user-nicknames-summary');
const addUserNicknameButton = document.getElementById('add-user-nickname');
const userNicknameTemplate = document.getElementById('user-nickname-template');
const muteUsersInput = document.getElementById('mute-users-enabled');
const mutedUsersList = document.getElementById('muted-users');
const mutedUsersSummary = document.getElementById('muted-users-summary');
const addMutedUserButton = document.getElementById('add-muted-user');
const mutedUserTemplate = document.getElementById('muted-user-template');
const status = document.getElementById('status');

let saveTimer = null;
let statusTimer = null;

function normalizeAccountName(value) {
  return String(value || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^@+/, '')
    .replace(/\/+$/, '')
    .replace(/\s+/g, '');
}

function normalizeUsername(value) {
  return normalizeAccountName(value);
}

function normalizeOrganization(value) {
  return normalizeAccountName(value);
}

function normalizeNickname(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function valuesFromRows(list, inputSelector, normalize) {
  const values = [];
  const seen = new Set();

  for (const input of list.querySelectorAll(inputSelector)) {
    const value = normalize(input.value);
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    values.push(value);
  }

  return values;
}

function mutedUsersFromRows() {
  return valuesFromRows(mutedUsersList, '.muted-user-input', normalizeUsername);
}

function mutedInboxAccountsFromRows() {
  return valuesFromRows(mutedInboxAccountsList, '.inbox-muted-account-input', normalizeUsername);
}

function notificationOrganizationsFromRows() {
  return valuesFromRows(
    notificationOrganizationsList,
    '.organization-input',
    normalizeOrganization,
  );
}

function userNicknamesFromRows() {
  const mappings = [];
  const seen = new Set();

  for (const row of userNicknamesList.querySelectorAll('.nickname-row')) {
    const username = normalizeUsername(row.querySelector('.nickname-username-input')?.value);
    const nickname = normalizeNickname(row.querySelector('.nickname-value-input')?.value);
    const key = username.toLowerCase();

    if (!username || !nickname || seen.has(key)) continue;
    seen.add(key);
    mappings.push({ username, nickname });
  }

  return mappings;
}

function addListEntryKeyboardBehavior({
  input,
  list,
  inputSelector,
  normalize,
  addRow,
  afterCommit = () => {},
}) {
  input.addEventListener('keydown', (event) => {
    const shouldAdvance = event.key === 'Enter'
      || (event.key === 'Tab' && !event.shiftKey);

    if (!shouldAdvance) return;

    const value = normalize(input.value);

    if (!value) {
      if (event.key === 'Enter') event.preventDefault();
      return;
    }

    event.preventDefault();
    input.value = value;
    afterCommit();
    queueSave();

    const inputs = [...list.querySelectorAll(inputSelector)];
    const nextInput = inputs[inputs.indexOf(input) + 1];

    if (nextInput) {
      nextInput.focus();
      return;
    }

    addRow('', { focus: true });
  });
}

function updateSummary(users = mutedUsersFromRows()) {
  mutedUsersSummary.textContent = users.length === 0
    ? 'None'
    : users.length === 1
      ? '1 person'
      : `${users.length} people`;
}

function updateNicknameSummary(mappings = userNicknamesFromRows()) {
  userNicknamesSummary.textContent = mappings.length === 0
    ? 'None'
    : mappings.length === 1
      ? '1 nickname'
      : `${mappings.length} nicknames`;
}

function updateEmptyState(list, rowSelector, message) {
  list.querySelector('.empty-state')?.remove();
  if (list.querySelector(rowSelector)) return;

  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.textContent = message;
  list.append(empty);
}

function updateMutedUsersEmptyState() {
  updateEmptyState(mutedUsersList, '.muted-user-row', 'Nobody is muted.');
}

function updateMutedInboxAccountsEmptyState() {
  updateEmptyState(mutedInboxAccountsList, '.inbox-muted-account-row', 'No inbox-only muted accounts.');
}

function updateOrganizationsEmptyState() {
  updateEmptyState(
    notificationOrganizationsList,
    '.organization-row',
    'No organization inboxes configured.',
  );
}

function updateNicknamesEmptyState() {
  updateEmptyState(userNicknamesList, '.nickname-row', 'No nicknames configured.');
}

function queueSave() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void saveSettings();
  }, 250);
}

function showSaved(message = 'Saved. Refresh open GitHub tabs to apply changes.') {
  window.clearTimeout(statusTimer);
  status.textContent = message;
  status.dataset.state = 'saved';
  statusTimer = window.setTimeout(() => {
    status.textContent = 'Changes save automatically.';
    delete status.dataset.state;
  }, 2500);
}

function showNotificationDotColor(color) {
  const custom = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  notificationDotColorInput.value = custom ? color : notificationDotColorInput.defaultValue;
  resetNotificationDotColorButton.disabled = !custom;
}

async function saveNotificationDotColor(color) {
  showNotificationDotColor(color);
  await chrome.storage.local.set({ notificationDotColor: color });
  showSaved('Saved.');
}

function addMutedInboxAccountRow(username = '', { focus = false } = {}) {
  mutedInboxAccountsList.querySelector('.empty-state')?.remove();

  const row = mutedInboxAccountTemplate.content.firstElementChild.cloneNode(true);
  const input = row.querySelector('.inbox-muted-account-input');
  const removeButton = row.querySelector('.remove-inbox-muted-account');
  input.value = username;
  addListEntryKeyboardBehavior({
    input,
    list: mutedInboxAccountsList,
    inputSelector: '.inbox-muted-account-input',
    normalize: normalizeUsername,
    addRow: addMutedInboxAccountRow,
  });
  input.addEventListener('input', queueSave);
  input.addEventListener('blur', () => {
    input.value = normalizeUsername(input.value);
    queueSave();
  });
  removeButton.addEventListener('click', () => {
    row.remove();
    updateMutedInboxAccountsEmptyState();
    void saveSettings();
  });
  mutedInboxAccountsList.append(row);
  if (focus) input.focus();
}

function addNotificationOrganizationRow(organization = '', { focus = false } = {}) {
  notificationOrganizationsList.querySelector('.empty-state')?.remove();

  const row = notificationOrganizationTemplate.content.firstElementChild.cloneNode(true);
  const input = row.querySelector('.organization-input');
  const removeButton = row.querySelector('.remove-notification-organization');

  input.value = organization;
  addListEntryKeyboardBehavior({
    input,
    list: notificationOrganizationsList,
    inputSelector: '.organization-input',
    normalize: normalizeOrganization,
    addRow: addNotificationOrganizationRow,
  });
  input.addEventListener('input', queueSave);
  input.addEventListener('blur', () => {
    input.value = normalizeOrganization(input.value);
    queueSave();
  });

  removeButton.addEventListener('click', () => {
    row.remove();
    updateOrganizationsEmptyState();
    void saveSettings();
  });

  notificationOrganizationsList.append(row);
  if (focus) input.focus();
}

function addUserNicknameRow(mapping = {}, { focus = false } = {}) {
  userNicknamesList.querySelector('.empty-state')?.remove();

  const row = userNicknameTemplate.content.firstElementChild.cloneNode(true);
  const usernameInput = row.querySelector('.nickname-username-input');
  const nicknameInput = row.querySelector('.nickname-value-input');
  const removeButton = row.querySelector('.remove-user-nickname');

  usernameInput.value = normalizeUsername(mapping.username);
  nicknameInput.value = normalizeNickname(mapping.nickname);

  const handleInput = () => {
    updateNicknameSummary();
    queueSave();
  };

  usernameInput.addEventListener('input', handleInput);
  nicknameInput.addEventListener('input', handleInput);

  usernameInput.addEventListener('blur', () => {
    usernameInput.value = normalizeUsername(usernameInput.value);
    updateNicknameSummary();
    queueSave();
  });

  nicknameInput.addEventListener('blur', () => {
    nicknameInput.value = normalizeNickname(nicknameInput.value);
    updateNicknameSummary();
    queueSave();
  });

  removeButton.addEventListener('click', () => {
    row.remove();
    updateNicknamesEmptyState();
    updateNicknameSummary();
    void saveSettings();
  });

  userNicknamesList.append(row);
  if (focus) usernameInput.focus();
}

function addMutedUserRow(username = '', { focus = false } = {}) {
  mutedUsersList.querySelector('.empty-state')?.remove();

  const row = mutedUserTemplate.content.firstElementChild.cloneNode(true);
  const input = row.querySelector('.muted-user-input');
  const removeButton = row.querySelector('.remove-muted-user');

  input.value = username;
  addListEntryKeyboardBehavior({
    input,
    list: mutedUsersList,
    inputSelector: '.muted-user-input',
    normalize: normalizeUsername,
    addRow: addMutedUserRow,
    afterCommit: updateSummary,
  });
  input.addEventListener('input', () => {
    updateSummary();
    queueSave();
  });
  input.addEventListener('blur', () => {
    input.value = normalizeUsername(input.value);
    updateSummary();
    queueSave();
  });

  removeButton.addEventListener('click', () => {
    row.remove();
    updateMutedUsersEmptyState();
    updateSummary();
    void saveSettings();
  });

  mutedUsersList.append(row);
  if (focus) input.focus();
}

async function loadSettings() {
  const settings = await chrome.storage.local.get({
    commitTitleEmojis: false,
    simplifyCommitMessages: false,
    defaultMergeMethod: 'github',
    webSquashFormattingEnabled: false,
    webSquashOmitEmojiBullets: false,
    webSquashFilterSync: true,
    webSquashSeparator: 'underscores',
    wrapDiffLines: true,
    fixCiEnabled: true,
    pullRequestSidebarToggleEnabled: true,
    ludicrousMode: false,
    spellcheckUseChatgptProject: false,
    spellcheckChatgptProjectUrl: '',
    hideCoauthorOnlyCommitDetails: false,
    blockTooltips: false,
    hideCopilot: true,
    rotate404FanArtEnabled: true,
    hideContributingGuidelinesNotice: true,
    hidePullRequestProtip: false,
    hidePullRequestMilestone: false,
    hideEmptySidebarSections: false,
    hidePullRequestParticipants: false,
    hidePullRequestMergeStatus: false,
    readyToMergeLabel: 'Ready to flip',
    hidePullRequestCodeButton: false,
    hideFooter: false,
    openCodeInVsCodeWeb: true,
    hideRepositoryTagsShortcut: true,
    hideUnprotectedBranchWarning: true,
    hideRepositorySocialActions: false,
    hideRepositoryWatch: null,
    hideRepositoryStar: null,
    hideRepositoryFork: null,
    hideRepositoryWatchButton: false,
    hideRepositoryStarButton: false,
    hideRepositoryForkButton: false,
    hideRepositoryPins: true,
    autoSetupNewForks: true,
    hideRepositoryOverviewName: false,
    hideMyNavigationLinks: false,
    hideHamburgerMenu: false,
    compactTopRightActions: false,
    hideNotificationsButton: false,
    hideSuggestedWorkflows: false,
    hideRepositoryLanguages: false,
    hideCommitHashCopy: false,
    hideRepositoryInsights: false,
    hideRepositoryCustomProperties: false,
    hideReportRepository: false,
    hideInboxWhileBusy: true,
    relativeTimesOnly: false,
    ownerAvatarHeaderEnabled: true,
    organizationNotificationInboxesEnabled: false,
    organizationInboxesUnreadOnly: false,
    notificationDotColor: '',
    excludeOrganizationNotificationsFromMainInbox: false,
    notificationOrganizations: [],
    mutedInboxAccounts: [],
    priorityPullRequests: [],
    priorityInboxAccounts: [],
    deleteMergedInboxBranches: false,
    mergedBranchCleanupAuthors: [],
    userNicknamesEnabled: true,
    rainbowOwnMentionsEnabled: false,
    userNicknames: [],
    conversationFirstNamesEnabled: false,
    preferDisplayNamesEnabled: false,
    muteUsersEnabled: true,
    mutedUsers: DEFAULT_MUTED_USERS,
  });

  commitTitleEmojisInput.checked = Boolean(settings.commitTitleEmojis);
  simplifyCommitMessagesInput.checked = Boolean(settings.simplifyCommitMessages);
  defaultMergeMethodInput.value = ['github', 'squash', 'merge', 'rebase'].includes(settings.defaultMergeMethod)
    ? settings.defaultMergeMethod : 'github';
  webSquashFormattingInput.checked = settings.webSquashFormattingEnabled === true;
  webSquashOmitEmojiBulletsInput.checked = settings.webSquashOmitEmojiBullets === true;
  webSquashFilterSyncInput.checked = settings.webSquashFilterSync !== false;
  webSquashSeparatorInput.value = ['underscores', 'hyphens', 'none'].includes(settings.webSquashSeparator)
    ? settings.webSquashSeparator : 'underscores';
  wrapDiffLinesInput.checked = Boolean(settings.wrapDiffLines);
  fixCiInput.checked = settings.fixCiEnabled !== false;
  pullRequestSidebarToggleInput.checked = Boolean(settings.pullRequestSidebarToggleEnabled);
  ludicrousModeInput.checked = settings.ludicrousMode === true;
  spellcheckUseProjectInput.checked = settings.spellcheckUseChatgptProject === true;
  spellcheckProjectUrlInput.value = settings.spellcheckChatgptProjectUrl || '';
  hideCoauthorOnlyCommitDetailsInput.checked = Boolean(settings.hideCoauthorOnlyCommitDetails);
  blockTooltipsInput.checked = Boolean(settings.blockTooltips);
  hideCopilotInput.checked = Boolean(settings.hideCopilot);
  rotate404FanArtInput.checked = Boolean(settings.rotate404FanArtEnabled);
  hideContributingGuidelinesNoticeInput.checked = Boolean(settings.hideContributingGuidelinesNotice);
  hidePullRequestProtipInput.checked = Boolean(settings.hidePullRequestProtip);
  hidePullRequestMilestoneInput.checked = Boolean(settings.hidePullRequestMilestone);
  hideEmptySidebarSectionsInput.checked = Boolean(settings.hideEmptySidebarSections);
  hidePullRequestParticipantsInput.checked = Boolean(settings.hidePullRequestParticipants);
  hidePullRequestMergeStatusInput.checked = Boolean(settings.hidePullRequestMergeStatus);
  readyToMergeLabelInput.value = typeof settings.readyToMergeLabel === 'string' ? settings.readyToMergeLabel : '';
  hidePullRequestCodeButtonInput.checked = Boolean(settings.hidePullRequestCodeButton);
  hideFooterInput.checked = Boolean(settings.hideFooter);
  openCodeInVsCodeWebInput.checked = Boolean(settings.openCodeInVsCodeWeb);
  hideRepositoryTagsShortcutInput.checked = Boolean(settings.hideRepositoryTagsShortcut);
  hideUnprotectedBranchWarningInput.checked = Boolean(settings.hideUnprotectedBranchWarning);
  hideRepositoryWatchInput.checked = Boolean(settings.hideRepositoryWatch ?? settings.hideRepositorySocialActions);
  hideRepositoryStarInput.checked = Boolean(settings.hideRepositoryStar ?? settings.hideRepositorySocialActions);
  hideRepositoryForkInput.checked = Boolean(settings.hideRepositoryFork ?? settings.hideRepositorySocialActions);
  hideRepositoryWatchButtonInput.checked = Boolean(settings.hideRepositoryWatchButton);
  hideRepositoryStarButtonInput.checked = Boolean(settings.hideRepositoryStarButton);
  hideRepositoryForkButtonInput.checked = Boolean(settings.hideRepositoryForkButton);
  hideRepositoryPinsInput.checked = Boolean(settings.hideRepositoryPins);
  autoSetupNewForksInput.checked = Boolean(settings.autoSetupNewForks);
  hideRepositoryOverviewNameInput.checked = Boolean(settings.hideRepositoryOverviewName);
  hideMyNavigationLinksInput.checked = Boolean(settings.hideMyNavigationLinks);
  hideHamburgerMenuInput.checked = Boolean(settings.hideHamburgerMenu);
  compactTopRightActionsInput.checked = settings.compactTopRightActions === true;
  hideNotificationsButtonInput.checked = settings.hideNotificationsButton === true;
  hideSuggestedWorkflowsInput.checked = Boolean(settings.hideSuggestedWorkflows);
  hideRepositoryLanguagesInput.checked = Boolean(settings.hideRepositoryLanguages);
  hideCommitHashCopyInput.checked = Boolean(settings.hideCommitHashCopy);
  hideRepositoryInsightsInput.checked = Boolean(settings.hideRepositoryInsights);
  hideRepositoryCustomPropertiesInput.checked = Boolean(settings.hideRepositoryCustomProperties);
  hideReportRepositoryInput.checked = Boolean(settings.hideReportRepository);
  hideInboxInput.checked = Boolean(settings.hideInboxWhileBusy);
  relativeTimesInput.checked = Boolean(settings.relativeTimesOnly);
  ownerAvatarHeaderInput.checked = Boolean(settings.ownerAvatarHeaderEnabled);
  organizationInboxesInput.checked = Boolean(settings.organizationNotificationInboxesEnabled);
  organizationInboxesUnreadOnlyInput.checked = Boolean(settings.organizationInboxesUnreadOnly);
  showNotificationDotColor(settings.notificationDotColor);
  excludeOrganizationNotificationsInput.checked = Boolean(settings.excludeOrganizationNotificationsFromMainInbox);
  userNicknamesInput.checked = Boolean(settings.userNicknamesEnabled);
  rainbowOwnMentionsInput.checked = settings.rainbowOwnMentionsEnabled === true;
  preferDisplayNamesInput.checked = Boolean(settings.preferDisplayNamesEnabled);
  conversationFirstNamesInput.checked = Boolean(settings.conversationFirstNamesEnabled);
  muteUsersInput.checked = Boolean(settings.muteUsersEnabled);

  const organizations = Array.isArray(settings.notificationOrganizations)
    ? settings.notificationOrganizations.map(normalizeOrganization).filter(Boolean)
    : [];

  const mutedInboxAccounts = Array.isArray(settings.mutedInboxAccounts)
    ? settings.mutedInboxAccounts.map(normalizeUsername).filter(Boolean)
    : [];
  const priority = globalThis.fracturedPriorityNotifications;
  priorityPullRequestsInput.value = priority.normalizeList(settings.priorityPullRequests, priority.normalizePull)
    .map(value => value.replace(/\/pull\/(\d+)$/, '#$1')).join('\n');
  priorityInboxAccountsInput.value = priority.normalizeList(settings.priorityInboxAccounts, priority.normalizeAccount).join('\n');
  mutedInboxAccountsList.replaceChildren();
  for (const account of mutedInboxAccounts) addMutedInboxAccountRow(account);
  updateMutedInboxAccountsEmptyState();
  deleteMergedInboxBranchesInput.checked = settings.deleteMergedInboxBranches === true;
  mergedBranchCleanupAuthorsInput.value = Array.isArray(settings.mergedBranchCleanupAuthors)
    ? settings.mergedBranchCleanupAuthors.join(', ') : '';

  notificationOrganizationsList.replaceChildren();
  for (const organization of organizations) addNotificationOrganizationRow(organization);
  updateOrganizationsEmptyState();

  const userNicknames = Array.isArray(settings.userNicknames)
    ? settings.userNicknames
      .map((mapping) => ({
        username: normalizeUsername(mapping?.username),
        nickname: normalizeNickname(mapping?.nickname),
      }))
      .filter((mapping) => mapping.username && mapping.nickname)
    : [];

  userNicknamesList.replaceChildren();
  for (const mapping of userNicknames) addUserNicknameRow(mapping);
  updateNicknamesEmptyState();
  updateNicknameSummary(userNicknames);

  const mutedUsers = Array.isArray(settings.mutedUsers)
    ? settings.mutedUsers.map(normalizeUsername).filter(Boolean)
    : DEFAULT_MUTED_USERS;

  mutedUsersList.replaceChildren();
  for (const username of mutedUsers) addMutedUserRow(username);
  updateMutedUsersEmptyState();
  updateSummary(mutedUsers);
}

function normalizeChatgptProjectUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.hostname !== 'chatgpt.com'
      || url.username || url.password || url.port || url.search || url.hash
      || !/^\/g\/g-p-[A-Za-z0-9_-]+\/project\/?$/.test(url.pathname)) return null;
    return `https://chatgpt.com${url.pathname.replace(/\/$/, '')}`;
  } catch {
    return null;
  }
}

async function saveSettings() {
  const providedProjectUrl = spellcheckProjectUrlInput.value.trim();
  const projectUrl = normalizeChatgptProjectUrl(providedProjectUrl);
  if (spellcheckUseProjectInput.checked && !projectUrl) {
    spellcheckProjectUrlInput.setCustomValidity('Enter a ChatGPT Project URL, such as https://chatgpt.com/g/g-p-…/project');
    status.textContent = 'A valid ChatGPT Project URL is required when project routing is enabled.';
    status.dataset.state = 'error';
    spellcheckProjectUrlInput.reportValidity();
    return;
  }
  spellcheckProjectUrlInput.setCustomValidity('');
  const notificationOrganizations = notificationOrganizationsFromRows();
  const priority = globalThis.fracturedPriorityNotifications;
  const pulls = priorityPullRequestsInput.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  const accounts = priorityInboxAccountsInput.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  for (const [input, values, normalize, error] of [
    [priorityPullRequestsInput, pulls, priority.normalizePull, 'Use a GitHub PR URL or owner/repo#123 on every line.'],
    [priorityInboxAccountsInput, accounts, priority.normalizeAccount, 'Use a GitHub username or profile URL on every line.'],
  ]) {
    const invalid = values.some(value => !normalize(value));
    input.setCustomValidity(invalid ? error : '');
    if (invalid) {
      status.textContent = error;
      status.dataset.state = 'error';
      input.reportValidity();
      return;
    }
  }
  const priorityPullRequests = priority.normalizeList(pulls, priority.normalizePull);
  const priorityInboxAccounts = priority.normalizeList(accounts, priority.normalizeAccount);
  const mutedInboxAccounts = mutedInboxAccountsFromRows();
  const userNicknames = userNicknamesFromRows();
  const mutedUsers = mutedUsersFromRows();

  await chrome.storage.local.set({
    commitTitleEmojis: commitTitleEmojisInput.checked,
    simplifyCommitMessages: simplifyCommitMessagesInput.checked,
    defaultMergeMethod: defaultMergeMethodInput.value,
    webSquashFormattingEnabled: webSquashFormattingInput.checked,
    webSquashOmitEmojiBullets: webSquashOmitEmojiBulletsInput.checked,
    webSquashFilterSync: webSquashFilterSyncInput.checked,
    webSquashSeparator: webSquashSeparatorInput.value,
    wrapDiffLines: wrapDiffLinesInput.checked,
    fixCiEnabled: fixCiInput.checked,
    pullRequestSidebarToggleEnabled: pullRequestSidebarToggleInput.checked,
    ludicrousMode: ludicrousModeInput.checked,
    spellcheckUseChatgptProject: spellcheckUseProjectInput.checked,
    spellcheckChatgptProjectUrl: projectUrl || providedProjectUrl,
    hideCoauthorOnlyCommitDetails: hideCoauthorOnlyCommitDetailsInput.checked,
    blockTooltips: blockTooltipsInput.checked,
    hideCopilot: hideCopilotInput.checked,
    rotate404FanArtEnabled: rotate404FanArtInput.checked,
    hideContributingGuidelinesNotice: hideContributingGuidelinesNoticeInput.checked,
    hidePullRequestProtip: hidePullRequestProtipInput.checked,
    hidePullRequestMilestone: hidePullRequestMilestoneInput.checked,
    hideEmptySidebarSections: hideEmptySidebarSectionsInput.checked,
    hidePullRequestParticipants: hidePullRequestParticipantsInput.checked,
    hidePullRequestMergeStatus: hidePullRequestMergeStatusInput.checked,
    readyToMergeLabel: readyToMergeLabelInput.value.trim(),
    hidePullRequestCodeButton: hidePullRequestCodeButtonInput.checked,
    hideFooter: hideFooterInput.checked,
    openCodeInVsCodeWeb: openCodeInVsCodeWebInput.checked,
    hideRepositoryTagsShortcut: hideRepositoryTagsShortcutInput.checked,
    hideUnprotectedBranchWarning: hideUnprotectedBranchWarningInput.checked,
    hideRepositoryWatch: hideRepositoryWatchInput.checked,
    hideRepositoryStar: hideRepositoryStarInput.checked,
    hideRepositoryFork: hideRepositoryForkInput.checked,
    hideRepositoryWatchButton: hideRepositoryWatchButtonInput.checked,
    hideRepositoryStarButton: hideRepositoryStarButtonInput.checked,
    hideRepositoryForkButton: hideRepositoryForkButtonInput.checked,
    hideRepositoryPins: hideRepositoryPinsInput.checked,
    autoSetupNewForks: autoSetupNewForksInput.checked,
    hideRepositoryOverviewName: hideRepositoryOverviewNameInput.checked,
    hideMyNavigationLinks: hideMyNavigationLinksInput.checked,
    hideHamburgerMenu: hideHamburgerMenuInput.checked,
    compactTopRightActions: compactTopRightActionsInput.checked,
    hideNotificationsButton: hideNotificationsButtonInput.checked,
    hideSuggestedWorkflows: hideSuggestedWorkflowsInput.checked,
    hideRepositoryLanguages: hideRepositoryLanguagesInput.checked,
    hideCommitHashCopy: hideCommitHashCopyInput.checked,
    hideRepositoryInsights: hideRepositoryInsightsInput.checked,
    hideRepositoryCustomProperties: hideRepositoryCustomPropertiesInput.checked,
    hideReportRepository: hideReportRepositoryInput.checked,
    hideInboxWhileBusy: hideInboxInput.checked,
    relativeTimesOnly: relativeTimesInput.checked,
    ownerAvatarHeaderEnabled: ownerAvatarHeaderInput.checked,
    organizationNotificationInboxesEnabled: organizationInboxesInput.checked,
    organizationInboxesUnreadOnly: organizationInboxesUnreadOnlyInput.checked,
    excludeOrganizationNotificationsFromMainInbox: excludeOrganizationNotificationsInput.checked,
    notificationOrganizations,
    mutedInboxAccounts,
    priorityPullRequests,
    priorityInboxAccounts,
    deleteMergedInboxBranches: deleteMergedInboxBranchesInput.checked,
    mergedBranchCleanupAuthors: [...new Set(
      mergedBranchCleanupAuthorsInput.value.split(',').map(normalizeUsername).filter(Boolean),
    )],
    userNicknamesEnabled: userNicknamesInput.checked,
    rainbowOwnMentionsEnabled: rainbowOwnMentionsInput.checked,
    preferDisplayNamesEnabled: preferDisplayNamesInput.checked,
    userNicknames,
    conversationFirstNamesEnabled: conversationFirstNamesInput.checked,
    muteUsersEnabled: muteUsersInput.checked,
    mutedUsers,
  });

  updateNicknameSummary(userNicknames);
  updateSummary(mutedUsers);
  showSaved();
}

commitTitleEmojisInput.addEventListener('change', () => void saveSettings());
simplifyCommitMessagesInput.addEventListener('change', () => void saveSettings());
defaultMergeMethodInput.addEventListener('change', () => void saveSettings());
webSquashFormattingInput.addEventListener('change', () => void saveSettings());
webSquashOmitEmojiBulletsInput.addEventListener('change', () => void saveSettings());
webSquashFilterSyncInput.addEventListener('change', () => void saveSettings());
webSquashSeparatorInput.addEventListener('change', () => void saveSettings());
wrapDiffLinesInput.addEventListener('change', () => void saveSettings());
fixCiInput.addEventListener('change', () => void saveSettings());
pullRequestSidebarToggleInput.addEventListener('change', () => void saveSettings());
ludicrousModeInput.addEventListener('change', () => void saveSettings());
spellcheckUseProjectInput.addEventListener('change', () => void saveSettings());
spellcheckProjectUrlInput.addEventListener('input', () => {
  spellcheckProjectUrlInput.setCustomValidity('');
  queueSave();
});
hideCoauthorOnlyCommitDetailsInput.addEventListener('change', () => void saveSettings());
blockTooltipsInput.addEventListener('change', () => void saveSettings());
hideCopilotInput.addEventListener('change', () => void saveSettings());
rotate404FanArtInput.addEventListener('change', () => void saveSettings());
hideContributingGuidelinesNoticeInput.addEventListener('change', () => void saveSettings());
hidePullRequestProtipInput.addEventListener('change', () => void saveSettings());
hidePullRequestMilestoneInput.addEventListener('change', () => void saveSettings());
hideEmptySidebarSectionsInput.addEventListener('change', () => void saveSettings());
hidePullRequestParticipantsInput.addEventListener('change', () => void saveSettings());
hidePullRequestMergeStatusInput.addEventListener('change', () => void saveSettings());
readyToMergeLabelInput.addEventListener('change', () => void saveSettings());
hidePullRequestCodeButtonInput.addEventListener('change', () => void saveSettings());
hideFooterInput.addEventListener('change', () => void saveSettings());
openCodeInVsCodeWebInput.addEventListener('change', () => void saveSettings());
hideRepositoryTagsShortcutInput.addEventListener('change', () => void saveSettings());
hideUnprotectedBranchWarningInput.addEventListener('change', () => void saveSettings());
hideRepositoryWatchInput.addEventListener('change', () => void saveSettings());
hideRepositoryStarInput.addEventListener('change', () => void saveSettings());
hideRepositoryForkInput.addEventListener('change', () => void saveSettings());
hideRepositoryWatchButtonInput.addEventListener('change', () => void saveSettings());
hideRepositoryStarButtonInput.addEventListener('change', () => void saveSettings());
hideRepositoryForkButtonInput.addEventListener('change', () => void saveSettings());
hideRepositoryPinsInput.addEventListener('change', () => void saveSettings());
autoSetupNewForksInput.addEventListener('change', () => void saveSettings());
hideRepositoryOverviewNameInput.addEventListener('change', () => void saveSettings());
hideMyNavigationLinksInput.addEventListener('change', () => void saveSettings());
hideHamburgerMenuInput.addEventListener('change', () => void saveSettings());
compactTopRightActionsInput.addEventListener('change', () => void saveSettings());
hideNotificationsButtonInput.addEventListener('change', () => void saveSettings());
hideSuggestedWorkflowsInput.addEventListener('change', () => void saveSettings());
hideRepositoryLanguagesInput.addEventListener('change', () => void saveSettings());
hideCommitHashCopyInput.addEventListener('change', () => void saveSettings());
hideRepositoryInsightsInput.addEventListener('change', () => void saveSettings());
hideRepositoryCustomPropertiesInput.addEventListener('change', () => void saveSettings());
hideReportRepositoryInput.addEventListener('change', () => void saveSettings());
hideInboxInput.addEventListener('change', () => void saveSettings());
relativeTimesInput.addEventListener('change', () => void saveSettings());
ownerAvatarHeaderInput.addEventListener('change', () => void saveSettings());
organizationInboxesInput.addEventListener('change', () => void saveSettings());
organizationInboxesUnreadOnlyInput.addEventListener('change', () => void saveSettings());
notificationDotColorInput.addEventListener('change', () => void saveNotificationDotColor(notificationDotColorInput.value));
resetNotificationDotColorButton.addEventListener('click', () => void saveNotificationDotColor(''));
excludeOrganizationNotificationsInput.addEventListener('change', () => void saveSettings());
priorityPullRequestsInput.addEventListener('change', () => void saveSettings());
priorityInboxAccountsInput.addEventListener('change', () => void saveSettings());
deleteMergedInboxBranchesInput.addEventListener('change', () => void saveSettings());
mergedBranchCleanupAuthorsInput.addEventListener('change', () => void saveSettings());
addMutedInboxAccountButton.addEventListener('click', () => {
  addMutedInboxAccountRow('', { focus: true });
});
addNotificationOrganizationButton.addEventListener('click', () => {
  addNotificationOrganizationRow('', { focus: true });
});
userNicknamesInput.addEventListener('change', () => void saveSettings());
rainbowOwnMentionsInput.addEventListener('change', () => void saveSettings());
preferDisplayNamesInput.addEventListener('change', () => void saveSettings());
conversationFirstNamesInput.addEventListener('change', () => void saveSettings());
addUserNicknameButton.addEventListener('click', () => {
  addUserNicknameRow({}, { focus: true });
  updateNicknameSummary();
});
muteUsersInput.addEventListener('change', () => void saveSettings());
addMutedUserButton.addEventListener('click', () => {
  addMutedUserRow('', { focus: true });
  updateSummary();
});

void loadSettings();
