const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const script = fs.readFileSync(path.join(__dirname, '../../options-page.js'), 'utf8');

test('Inbox is keyboard reachable, and People shortcut reveals and focuses priority accounts', () => {
  const names = ['general', 'inbox', 'repositories', 'people', 'commits', 'pull-requests'];
  const panels = names.map(name => ({ id: 'settings-panel-' + name, hidden: true }));
  const handlers = new Map();
  let focused = null, saved = 'settings-tab-people';
  const tabs = names.map(name => ({
    id: 'settings-tab-' + name,
    attrs: { 'aria-controls': 'settings-panel-' + name },
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return this.attrs[key]; },
    addEventListener(event, listener) { handlers.set(this.id + ':' + event, listener); },
    focus() { focused = this.id; }
  }));
  const details = { open: false };
  const target = {
    id: 'priority-inbox-accounts',
    closest(selector) { return selector === 'details' ? details : panels[1]; },
    focus() { focused = this.id; }
  };
  const shortcut = {
    dataset: { settingsTarget: target.id },
    addEventListener(event, listener) { handlers.set('shortcut:' + event, listener); }
  };
  vm.runInNewContext(script, {
    document: {
      querySelectorAll(selector) {
        if (selector === '.settings-category-tab') return tabs;
        if (selector === '.settings-panel') return panels;
        if (selector === '[data-settings-target]') return [shortcut];
        throw Error('Unknown selector ' + selector);
      },
      getElementById(id) { return id === target.id ? target : null; }
    },
    sessionStorage: {
      getItem() { return saved; },
      setItem(_key, value) { saved = value; }
    }
  });
  assert.equal(panels[3].hidden, false, 'Restore the selected People tab');
  handlers.get('shortcut:click')();
  assert.equal(tabs[1].attrs['aria-selected'], 'true');
  assert.equal(tabs[1].tabIndex, 0);
  assert.equal(panels[1].hidden, false);
  assert.equal(panels[3].hidden, true);
  assert.equal(details.open, true);
  assert.equal(focused, target.id);
  assert.equal(saved, tabs[1].id);
  let prevented = false;
  handlers.get(tabs[1].id + ':keydown')({ key: 'ArrowLeft', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(panels[0].hidden, false);
  assert.equal(focused, tabs[0].id);
  handlers.get(tabs[0].id + ':keydown')({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(panels[1].hidden, false);
  assert.equal(focused, tabs[1].id);
});
