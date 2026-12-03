(() => {
  'use strict';

  const PENDING_KEY = 'fractured:new-fork-setup-pending';
  const RESULT_KEY = 'fractured:new-fork-setup-result';
  const EXPIRY_MS = 20 * 60 * 1000;
  const NAME_SELECTOR = '#repository_name, #repository-name-input, '
    + 'input[name="repository[name]"], input[name="repository_name"], '
    + 'input[name="repositoryName"], input[aria-label="Repository name"]';
  const clearedFields = new WeakSet();
  let enabled = false;
  let busy = false;
  let submittedHere = false;

  function forkSource(pathname) {
    const match = /^\/([^/]+)\/([^/]+)\/fork\/?$/.exec(pathname);
    return match ? (match[1] + '/' + match[2]) : null;
  }

  function newRepositoryOwner(pathname) {
    if (pathname === '/new' || pathname === '/new/') return '';
    const match = /^\/(?:organizations|orgs)\/([^/]+)\/repositories\/new\/?$/.exec(pathname);
    return match ? match[1] : null;
  }

  function creationIntent(pathname, name) {
    const source = forkSource(pathname);
    if (source) return { kind: 'fork', source };

    const owner = newRepositoryOwner(pathname);
    if (owner === null || typeof name !== 'string' || !/^[\w.-]+$/.test(name.trim())) {
      return null;
    }
    return { kind: 'repository', name: name.trim(), owner: owner || null };
  }

  function repositoryRoot(pathname) {
    const match = /^\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
    return match ? (match[1] + '/' + match[2]) : null;
  }

  function isRecentlyCreated(repository, now) {
    const age = now - Date.parse(repository?.created_at);
    return Number.isFinite(age) && age >= -120000 && age <= EXPIRY_MS;
  }

  function matchesNewFork(repository, source, now = Date.now()) {
    return repository?.fork === true
      && typeof source === 'string'
      && typeof repository?.parent?.full_name === 'string'
      && repository.parent.full_name.toLowerCase() === source.toLowerCase()
      && isRecentlyCreated(repository, now);
  }

  function matchesNewRepository(repository, intent, now = Date.now()) {
    const parts = typeof repository?.full_name === 'string'
      ? repository.full_name.split('/') : [];
    return repository?.fork === false && parts.length === 2
      && typeof intent?.name === 'string'
      && parts[1].toLowerCase() === intent.name.toLowerCase()
      && (!intent.owner || parts[0].toLowerCase() === intent.owner.toLowerCase())
      && isRecentlyCreated(repository, now);
  }

  function normalizedText(element) {
    return (element?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function labelMatches(element, text) {
    const label = normalizedText(element).toLowerCase();
    const expected = text.toLowerCase();
    return label === expected || label.startsWith(expected + ' ');
  }

  function findCreationName(container) {
    return container.querySelector(NAME_SELECTOR)
      || [...container.querySelectorAll('label')].find(label =>
        /^repository name\s*\**$/i.test(normalizedText(label))
        && label.control?.matches('input[type="text"]'),
      )?.control;
  }

  function matchesCreationNavigation(page, creationPath) {
    if (page.submittedHere) return true;
    return [page.referrer, page.previousUrl].some(url => {
      try {
        const previous = new URL(url);
        return previous.origin === page.origin && previous.pathname === creationPath;
      } catch {
        return false;
      }
    });
  }

  function findAboutDescription(dialog) {
    const field = dialog.querySelector(
      'textarea[name*="description" i], input[name*="description" i], #repository_description',
    );
    if (field) return field;

    for (const label of dialog.querySelectorAll('label')) {
      if (normalizedText(label).toLowerCase() === 'description'
        && label.control?.matches('input[type="text"], textarea')
        && dialog.contains(label.control)) {
        return label.control;
      }
    }
    return null;
  }

  function matchesPrivateCreation(repository, pending, page, now = Date.now()) {
    const parts = repository.split('/');
    const age = now - pending.createdAt;
    return pending.kind === 'repository' && parts.length === 2
      && typeof pending.name === 'string'
      && parts[1].toLowerCase() === pending.name.toLowerCase()
      && (!pending.owner || parts[0].toLowerCase() === pending.owner.toLowerCase())
      && age >= 0 && age <= 120000
      && page.repository?.toLowerCase() === repository.toLowerCase()
      && page.isPrivate === 'true' && page.isFork === 'false'
      && page.canEdit === true
      && page.fromCreation === true;
  }

  // Export the pure guards without starting browser automation in Node tests.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      forkSource, newRepositoryOwner, creationIntent, repositoryRoot,
      matchesNewFork, matchesNewRepository, matchesPrivateCreation, labelMatches,
      findCreationName, matchesCreationNavigation, findAboutDescription, setCheckbox,
    };
    return;
  }

  function readJSON(key) {
    try {
      return JSON.parse(sessionStorage.getItem(key) || 'null');
    } catch {
      sessionStorage.removeItem(key);
      return null;
    }
  }

  function readPending() {
    const item = readJSON(PENDING_KEY);
    if (!item || !Number.isFinite(item.createdAt)
      || Date.now() - item.createdAt > EXPIRY_MS
      || item.createdAt - Date.now() > 120000) {
      sessionStorage.removeItem(PENDING_KEY);
      return null;
    }
    return item;
  }

  function savePending(item) {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(item));
  }

  function recordCreationIntent(container = document) {
    if (!enabled) return;
    const intent = creationIntent(location.pathname, findCreationName(container)?.value);
    if (!intent) return;
    submittedHere = true;
    savePending({ ...intent, creationPath: location.pathname,
      createdAt: Date.now(), stage: 'landing', warnings: [] });
  }

  function clearTextField(field) {
    if (!field || !field.value) return;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set;
    if (setter) setter.call(field, '');
    else field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clearCreationDescription() {
    if (!enabled || (!forkSource(location.pathname)
      && newRepositoryOwner(location.pathname) === null)) return;
    for (const field of document.querySelectorAll(
      'input[name*="description" i], textarea[name*="description" i]',
    )) {
      if (clearedFields.has(field)) continue;
      clearedFields.add(field);
      clearTextField(field);
    }
  }

  function handleCreationSubmit(event) {
    if (event.target?.tagName?.toLowerCase() !== 'form') return;
    recordCreationIntent(event.target);
  }

  function handleCreationClick(event) {
    if (!forkSource(location.pathname) && newRepositoryOwner(location.pathname) === null) {
      return;
    }
    const button = event.target?.closest?.('button, input[type="submit"]');
    if (button && /^(create fork|create repository)$/i.test(
      (button.textContent || button.value || '').trim(),
    )) recordCreationIntent();
  }

  function findCheckbox(container, label, names = []) {
    for (const name of names) {
      const field = container.querySelector('input[name="' + name + '"]');
      if (field?.type === 'checkbox') return field;
    }
    for (const candidate of container.querySelectorAll('label')) {
      if (!labelMatches(candidate, label)) continue;
      const field = candidate.control
        || candidate.querySelector('input[type="checkbox"], [role="checkbox"]')
        || (candidate.htmlFor && document.getElementById(candidate.htmlFor));
      if (field && (field.type === 'checkbox' || field.getAttribute('role') === 'checkbox')) {
        return field;
      }
    }
    return null;
  }

  function isChecked(field) {
    return field.type === 'checkbox'
      ? field.checked
      : field.getAttribute('aria-checked') === 'true';
  }

  function setCheckbox(field, checked) {
    if (field && isChecked(field) === checked) return true;
    if (!field || field.disabled || field.getAttribute('aria-disabled') === 'true') return false;
    if (isChecked(field) !== checked) field.click();
    return true;
  }

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function waitFor(find, timeout = 6000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const found = find();
      if (found) return found;
      await pause(125);
    }
    return null;
  }

  function findAboutEditButton() {
    const explicit = [...document.querySelectorAll('button, a, [role="button"]')]
      .find(element => /edit repository (details|metadata)/i.test(
        (element.getAttribute('aria-label') || '') + ' '
        + (element.getAttribute('title') || ''),
      ));
    if (explicit) return explicit;

    const heading = [...document.querySelectorAll('h2, h3')].find(element =>
      normalizedText(element) === 'About');
    const section = heading?.closest('aside, section, [class*="SidebarAbout"]')
      || heading?.parentElement?.parentElement;
    return section?.querySelector('button[aria-label*="Edit"], button[title*="Edit"]') || null;
  }

  async function configureAbout(warnings) {
    let lastClick;
    const dialog = await waitFor(() => {
      const openDialog = [...document.querySelectorAll(
        '[role="dialog"], dialog, [aria-modal="true"]',
      )].find(node => node.getClientRects().length
        && /releases|packages/i.test(normalizedText(node)));
      if (openDialog) return openDialog;

      // GitHub can render the edit button before React attaches its click handler.
      const now = Date.now();
      if (lastClick === undefined || now - lastClick >= 500) {
        const editButton = findAboutEditButton();
        if (editButton) {
          lastClick = now;
          editButton.click();
        }
      }
      return null;
    }, 12000);
    if (!dialog) {
      warnings.push(lastClick === undefined ? 'About editor not found' : 'About dialog did not open');
      return;
    }

    const description = findAboutDescription(dialog);
    const website = dialog.querySelector(
      'input[name*="homepage" i], input[id*="homepage" i], '
      + 'input[name*="website" i], input[id*="website" i], input[type="url"]',
    );
    const releases = findCheckbox(dialog, 'Releases');
    const packages = findCheckbox(dialog, 'Packages');
    const saveButton = [...dialog.querySelectorAll('button, input[type="submit"]')]
      .find(node => /^save changes$/i.test((node.textContent || node.value || '').trim()));

    if (!saveButton) {
      warnings.push('About save button not found');
      return;
    }
    if (!description) warnings.push('Description field not found');
    if (!website) warnings.push('Website URL field not found');
    if (!releases) warnings.push('Releases checkbox not found');
    if (!packages) warnings.push('Packages checkbox not found');
    clearTextField(description);
    clearTextField(website);
    if (releases) setCheckbox(releases, false);
    if (packages) setCheckbox(packages, false);
    saveButton.click();
    await pause(1500);
  }

  async function configureGeneralSettings(warnings) {
    const targets = [
      { label: 'Projects', names: ['repository[has_projects]', 'has_projects'], checked: false },
      { label: 'Wikis', names: ['repository[has_wiki]', 'has_wiki'], checked: false },
      {
        label: 'Automatically delete head branches',
        names: ['repository[delete_branch_on_merge]', 'delete_branch_on_merge'],
        checked: true,
      },
    ];

    for (const target of targets) {
      const field = await waitFor(() => findCheckbox(document, target.label, target.names), 4000);
      if (!field) {
        warnings.push(target.label + ' setting not found');
        continue;
      }
      if (!setCheckbox(field, target.checked)) {
        warnings.push(target.label + ' setting is unavailable');
      }
      // GitHub autosaves its General settings toggles; allow each request to settle
      // before changing another checkbox or leaving the page.
      await pause(900);
    }
    await pause(1200);
  }

  async function verifyGeneralSettings(repository, warnings) {
    try {
      const response = await fetch('/' + repository + '/settings', {
        credentials: 'same-origin', cache: 'no-store',
      });
      if (!response.ok || new URL(response.url).pathname !== '/' + repository + '/settings') {
        warnings.push('Could not verify saved repository settings');
        return;
      }
      const saved = new DOMParser().parseFromString(await response.text(), 'text/html');
      const expected = [
        ['Projects', ['repository[has_projects]', 'has_projects'], false],
        ['Wikis', ['repository[has_wiki]', 'has_wiki'], false],
        ['Automatically delete head branches',
          ['repository[delete_branch_on_merge]', 'delete_branch_on_merge'], true],
      ];
      for (const [label, names, checked] of expected) {
        const field = findCheckbox(saved, label, names);
        if (!field || isChecked(field) !== checked) warnings.push(label + ' did not persist');
      }
    } catch {
      warnings.push('Could not verify saved repository settings');
    }
  }

  function finish(item, repository) {
    sessionStorage.removeItem(PENDING_KEY);
    sessionStorage.setItem(RESULT_KEY, JSON.stringify({
      repository, warnings: item.warnings, finishedAt: Date.now(),
    }));
    location.assign('/' + repository);
  }

  function showResult(repository) {
    const result = readJSON(RESULT_KEY);
    if (result?.repository !== repository) return;
    sessionStorage.removeItem(RESULT_KEY);
    const hasWarnings = result.warnings.length > 0;
    const notice = document.createElement('div');
    notice.style.cssText = 'position:fixed;inset-inline-end:16px;bottom:16px;z-index:2147483647;'
      + 'box-sizing:border-box;width:min(420px, calc(100% - 32px));'
      + 'display:flex;align-items:center;gap:16px;padding:16px;'
      + 'border:1px solid var(--borderColor-default, #d0d7de);'
      + 'border-inline-start:4px solid ' + (hasWarnings
        ? 'var(--borderColor-attention-emphasis, #9a6700);'
        : 'var(--borderColor-success-emphasis, #1a7f37);')
      + 'border-radius:12px;background:var(--bgColor-overlay, Canvas);'
      + 'color:var(--fgColor-default, CanvasText);'
      + 'box-shadow:var(--shadow-floating-medium, 0 8px 24px #0003);font-size:14px;line-height:1.5;';

    const content = document.createElement('div');
    content.setAttribute('role', 'status');
    content.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere;';
    const title = document.createElement('strong');
    title.textContent = hasWarnings ? 'Repository setup needs attention' : 'Repository setup';
    const message = document.createElement('div');
    message.style.cssText = 'margin-top:2px;color:var(--fgColor-muted, CanvasText);';
    message.textContent = hasWarnings
      ? result.warnings.join('. ') + '.'
      : 'Fractured submitted your new repository preferences.';
    content.append(title, message);

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'btn';
    dismiss.textContent = 'Dismiss';
    dismiss.style.flexShrink = '0';
    dismiss.addEventListener('click', () => notice.remove());
    notice.append(content, dismiss);
    (document.body || document.documentElement).append(notice);
  }

  function hasCreationNavigation(pending) {
    const activation = window.navigation?.activation;
    return matchesCreationNavigation({
      submittedHere,
      origin: location.origin,
      referrer: document.referrer,
      previousUrl: activation?.navigationType === 'push' ? activation.from?.url : undefined,
    }, pending.creationPath);
  }

  function privateCreationPage(repository, pending) {
    const meta = name => document.querySelector('meta[name="' + name + '"]')?.content;
    return matchesPrivateCreation(repository, pending, {
      repository: meta('octolytics-dimension-repository_nwo'),
      isPrivate: meta('octolytics-dimension-repository_private'),
      isFork: meta('octolytics-dimension-repository_is_fork'),
      canEdit: Boolean(findAboutEditButton()
        || document.querySelector('a[href="/' + repository + '/settings"]')),
      fromCreation: hasCreationNavigation(pending),
    });
  }

  async function validateCreation(repository, pending) {
    if (pending.kind === 'repository' && hasCreationNavigation(pending)
      && document.querySelector('meta[name="octolytics-dimension-repository_private"][content="true"]')) {
      // The anonymous API cannot see private repositories. The settings tab
      // or About edit control can appear after the initial page metadata.
      return Boolean(await waitFor(() => privateCreationPage(repository, pending), 4000));
    }

    try {
      const response = await fetch(
        'https://api.github.com/repos/' + repository.split('/').map(encodeURIComponent).join('/'),
        { credentials: 'omit', headers: { Accept: 'application/vnd.github+json' } },
      );
      if (!response.ok) return false;
      const metadata = await response.json();
      return pending.kind === 'repository'
        ? matchesNewRepository(metadata, pending)
        : matchesNewFork(metadata, pending.source);
    } catch {
      return false;
    }
  }

  async function run() {
    if (!enabled || busy) return;
    if (forkSource(location.pathname) || newRepositoryOwner(location.pathname) !== null) {
      clearCreationDescription();
      return;
    }

    const repository = repositoryRoot(location.pathname);
    const pending = readPending();
    if (!pending) {
      if (repository) showResult(repository);
      return;
    }

    if (pending.stage === 'landing' && repository) {
      busy = true;
      try {
        if (!await validateCreation(repository, pending)) {
          // Never configure an unrelated or preexisting repository.
          sessionStorage.removeItem(PENDING_KEY);
          return;
        }
        pending.repository = repository;
        pending.stage = 'about';
        savePending(pending);
        await configureAbout(pending.warnings);
        pending.stage = 'settings';
        savePending(pending);
        location.assign('/' + repository + '/settings');
      } catch {
        pending.warnings.push('About setup encountered an error');
        pending.stage = 'settings';
        savePending(pending);
        location.assign('/' + repository + '/settings');
      } finally {
        busy = false;
      }
    } else if (pending.stage === 'about' && repository === pending.repository) {
      busy = true;
      try {
        await configureAbout(pending.warnings);
        pending.stage = 'settings';
        savePending(pending);
        location.assign('/' + repository + '/settings');
      } catch {
        pending.warnings.push('About setup encountered an error');
        pending.stage = 'settings';
        savePending(pending);
        location.assign('/' + repository + '/settings');
      } finally {
        busy = false;
      }
    } else if (pending.stage === 'settings'
      && location.pathname.replace(/\/$/, '') === '/' + pending.repository + '/settings') {
      busy = true;
      try {
        await configureGeneralSettings(pending.warnings);
        await verifyGeneralSettings(pending.repository, pending.warnings);
      } catch {
        pending.warnings.push('General settings setup encountered an error');
      } finally {
        finish(pending, pending.repository);
        busy = false;
      }
    }
  }

  async function start() {
    const settings = await chrome.storage.local.get({ autoSetupNewForks: true });
    enabled = settings.autoSetupNewForks === true;
    if (!enabled) return;

    document.addEventListener('submit', handleCreationSubmit, true);
    document.addEventListener('click', handleCreationClick, true);
    document.addEventListener('turbo:load', () => { void run(); });
    document.addEventListener('pjax:end', () => { void run(); });
    window.addEventListener('popstate', () => { void run(); });
    await run();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void start(); }, { once: true });
  } else {
    void start();
  }
})();
