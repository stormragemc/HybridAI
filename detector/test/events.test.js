import assert from 'node:assert/strict';
import test from 'node:test';
import { installEventRecorder } from '../src/events.js';

function pageFixture() {
  const installed = new Map();
  let observing = false;
  let onMutation;
  let clock = 100;
  class Element {
    constructor(options = {}) {
      Object.assign(this, { ignored: false, disabled: false, privateField: false, attributes: {} }, options);
    }

    closest(selector) {
      if (selector === '[data-friction-ignore]') return this.ignored ? this : null;
      if (selector.startsWith(':disabled')) return this.disabled ? this : null;
      if (selector.startsWith('input[type="password"]')) return this.privateField ? this : null;
      if (selector === 'form') return this.form ?? null;
      if (selector.startsWith('dialog,')) return this.dialog ?? null;
      if (selector.startsWith('select,')) return this.widget ? this : null;
      return this;
    }

    matches(selector) {
      return Boolean(this.textarea && selector.startsWith('textarea')
        || this.submit && selector.startsWith('button:not')
        || this.autofill && selector === ':autofill'
        || this.tab && selector === '[role="tab"]');
    }

    getBoundingClientRect() {
      return { left: 50, top: 50, width: 100, height: 30, right: 150, bottom: 80 };
    }

    getAttribute(name) {
      if (Object.hasOwn(this.attributes, name)) return this.attributes[name];
      return name === 'aria-invalid' ? 'true' : null;
    }
  }

  const button = new Element({ disabled: true });
  const overlay = new Element({ ignored: true });
  const sensitive = new Element({ privateField: true });
  const controlled = new Element({ attributes: { 'aria-busy': 'true' } });
  const doc = {
    ownerDocument: null,
    documentElement: new Element(),
    getSelection: () => ({ isCollapsed: true }),
    elementsFromPoint: () => [button],
    getElementById: (name) => name === 'result' ? controlled : null,
    addEventListener(type, listener) { installed.set(type, listener); },
    removeEventListener(type, listener) {
      assert.equal(installed.get(type), listener);
      installed.delete(type);
    },
    defaultView: {
      Element,
      CSS: { supports: (selector) => selector === 'selector(:autofill)' },
      getComputedStyle: () => ({ cursor: 'pointer' }),
      MutationObserver: class {
        constructor(listener) { onMutation = listener; }
        observe() { observing = true; }
        disconnect() { observing = false; }
      }
    }
  };

  const events = [];
  const cleanup = installEventRecorder(doc, (event) => events.push(event), () => clock);
  function emit(type, target, options = {}) {
    clock += 100;
    installed.get(type)({
      target, composedPath: () => [target, doc], pointerId: 1,
      clientX: 80, clientY: 65, button: 0, ...options
    });
  }
  return {
    Element, button, overlay, sensitive, controlled, events, emit, cleanup, installed,
    mutate: (changes) => onMutation(changes), observing: () => observing
  };
}

test('pointer recorder tracks a blocked control even when there is no click', () => {
  const fixture = pageFixture();
  const { button, emit, events, cleanup, installed, observing } = fixture;
  emit('pointerdown', button);
  emit('pointerup', button);
  emit('pointerdown', button);
  emit('pointerup', button);
  assert.equal(events.length, 2);
  assert.ok(events.every((event) => event.type === 'press' && event.disabled));
  assert.equal(events[0].id, events[1].id);
  cleanup();
  assert.equal(installed.size, 0);
  assert.equal(observing(), false);
});

test('overlay and sensitive edits stay out, and a moving gesture counts only as a drag', () => {
  const fixture = pageFixture();
  const { button, overlay, sensitive, emit, events, cleanup } = fixture;
  emit('pointerdown', overlay);
  emit('pointerup', overlay);
  emit('keydown', sensitive, { key: 'a' });
  emit('pointerdown', button, { pointerType: 'pen' });
  emit('pointerup', button, { clientX: 165 });
  assert.deepEqual(events.map(({ type, pointerType }) => [type, pointerType]), [['drag', 'pen']]);
  cleanup();
});

test('an unsupported key stays out while validation events and keyboard presses are observed', () => {
  const fixture = pageFixture();
  const { button, overlay, mutate, emit, events, cleanup } = fixture;
  emit('keydown', button, { key: 'F2' });
  emit('click', button, { detail: 0 });
  mutate([
    { target: overlay, attributeName: 'aria-expanded', type: 'attributes' },
    { target: button, attributeName: 'aria-invalid', type: 'attributes' }
  ]);
  assert.deepEqual(events.map((entry) => entry.type), ['press', 'invalid']);
  cleanup();
});

test('mutations distinguish busy transitions and use the same identity as aria-controls', () => {
  const { button, controlled, emit, mutate, events, cleanup } = pageFixture();
  button.attributes['aria-controls'] = 'result';
  emit('click', button, { detail: 0 });
  const changed = (oldValue) => [{ type: 'attributes', target: controlled, attributeName: 'aria-busy', oldValue }];
  mutate(changed('false'));
  mutate(changed('true'));
  controlled.attributes['aria-busy'] = 'false';
  mutate(changed('true'));
  assert.deepEqual(events.map((event) => event.type), ['press', 'response', 'response']);
  assert.deepEqual(events.slice(1).map((event) => event.responses[0].kind), ['loading-start', 'loading-end']);
  assert.ok(events.slice(1).every((event) => event.responses[0].id === events[0].controlledIds[0]));
  cleanup();
});

test('keyboard intent separates tab direction, widget arrows, Enter contexts and actual submission', () => {
  const { Element, button, emit, events, cleanup } = pageFixture();
  const dialog = new Element();
  const target = new Element({ dialog, textarea: true });
  const dropdown = new Element({ widget: true });
  const submit = new Element({ submit: true, form: new Element() });
  emit('keydown', button, { key: 'Tab' });
  emit('focusin', target);
  emit('keydown', target, { key: 'Tab', shiftKey: true });
  emit('focusin', button);
  emit('keydown', dropdown, { key: 'ArrowDown', repeat: true });
  emit('keydown', target, { key: 'Enter' });
  emit('keydown', submit, { key: 'Enter' });
  emit('submit', submit.form);
  emit('keydown', target, { key: 'Escape' });
  assert.deepEqual(events.filter((event) => event.type === 'key-action').map((event) => event.kind),
    ['tabForward', 'tabBackward', 'widgetArrows', 'enterNewline', 'enterSubmit', 'escape']);
  assert.deepEqual(events.filter((event) => event.type === 'focus').map((event) => event.navigation),
    ['tabForward', 'tabBackward']);
  assert.equal(events.find((event) => event.kind === 'widgetArrows').repeat, true);
  assert.equal(events.find((event) => event.kind === 'escape').inWidget, true);
  assert.equal(events.filter((event) => event.type === 'form-submit').length, 1);
  cleanup();
});

test('committed edit categories and dialog selections preserve only intended metadata', () => {
  const { Element, sensitive, emit, events, mutate, cleanup } = pageFixture();
  const field = new Element({ textarea: true });
  const filled = new Element({ autofill: true });
  const tab = new Element({ tab: true, attributes: { 'aria-selected': 'true' } });
  emit('input', sensitive, { inputType: 'insertFromPaste', data: 'secret' });
  emit('input', field, { inputType: 'insertFromPaste', data: 'secret' });
  emit('input', field, { inputType: 'historyUndo' });
  emit('input', field, { inputType: 'insertText', isComposing: true });
  emit('compositionend', field, { data: 'secret' });
  emit('input', filled, { data: 'secret' });
  mutate([{ target: tab, attributeName: 'aria-selected', type: 'attributes', oldValue: 'false' }]);
  assert.deepEqual(events.map((event) => event.kind), ['pastes', 'undo', 'composing', 'compositionEnds', 'autofills', 'section']);
  assert.doesNotMatch(JSON.stringify(events), /secret/);
  cleanup();
});

test('Escape is logged separately from a subsequently observed dialog close', () => {
  const { Element, emit, mutate, events, cleanup } = pageFixture();
  const dialog = new Element({ attributes: { open: null } });
  const focused = new Element({ dialog });
  emit('keydown', focused, { key: 'Escape' });
  mutate([{ type: 'attributes', target: dialog, attributeName: 'open', oldValue: '' }]);
  assert.deepEqual(events.filter((event) => event.type === 'key-action').map((event) => event.kind),
    ['escape', 'widgetClosesAfterEscape']);
  cleanup();
});
