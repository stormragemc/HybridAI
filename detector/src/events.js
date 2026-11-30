import { classifyInput } from './interaction.js';

const CONTROL_SELECTOR = [
  'a[href]', 'button', 'input:not([type="hidden"])', 'textarea', 'select', 'summary',
  '[role="button"]', '[role="link"]', '[role="menuitem"]', '[role="tab"]',
  '[role="checkbox"]', '[role="combobox"]', '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(',');
const FIELD_SELECTOR = 'textarea,select,input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]),[contenteditable="true"]';
const NOTICE_SELECTOR = '[role="alert"],[role="status"],[role="dialog"],dialog[open]';
const IGNORE_SELECTOR = '[data-friction-ignore]';
const PRIVATE_FIELD = 'input[type="password"], input[autocomplete^="cc-"], [data-friction-private]';
const DIALOG_SELECTOR = 'dialog,[role="dialog"],[role="alertdialog"]';
const ARROW_WIDGET = 'select,[role="menu"],[role="menubar"],[role="listbox"],[role="combobox"],[role="tablist"],[role="tree"],[role="grid"],[role="radiogroup"],input[type="radio"]';
const ESCAPE_WIDGET = DIALOG_SELECTOR + ',' + ARROW_WIDGET + ',[aria-expanded="true"]';
const SUBMIT_CONTROL = 'button:not([type]),button[type="submit"],input[type="submit"],input[type="image"]';
const POINTER_TYPES = new Set(['mouse', 'touch', 'pen']);

export function installEventRecorder(root, record, now) {
  const doc = root.ownerDocument ?? root;
  const win = doc.defaultView;
  const canDetectAutofill = win.CSS?.supports('selector(:autofill)');
  const listeners = [];
  const pressed = new Map();
  const identities = new WeakMap();
  let nextIdentity = 1;
  let lastMove = -Infinity;
  let lastNavigation;
  let lastEscape;
  const fieldKeys = new WeakMap();
  const scrollTimes = new WeakMap();
  const scrollPositions = new WeakMap();
  const routeIds = new Map();
  let route;

  function id(element) {
    if (!element) return 0;
    if (!identities.has(element)) identities.set(element, nextIdentity++);
    return identities.get(element);
  }

  function elementOf(target) {
    return target instanceof win.Element ? target : null;
  }

  function inside(element) {
    return root === doc || root.contains(element);
  }

  function isIgnored(element) {
    return Boolean(element && (element.closest(IGNORE_SELECTOR) || !inside(element)));
  }

  function eventElement(event) {
    const elements = event.composedPath().filter((target) => target instanceof win.Element);
    if (elements.some((element) => element.closest(IGNORE_SELECTOR))) return null;
    const element = elements[0] ?? elementOf(event.target);
    return isIgnored(element) ? null : element;
  }

  function pointerType(event) {
    return POINTER_TYPES.has(event.pointerType) ? event.pointerType : 'unknown';
  }

  function horizontalScroller(element) {
    for (let node = element; node; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 2
        && /^(auto|scroll|overlay)$/.test(win.getComputedStyle(node).overflowX)) return node;
    }
    return null;
  }

  function captureRoute() {
    if (!win.location) return;
    const key = win.location.pathname + win.location.hash.split('?')[0];
    if (key === route) return;
    const initial = route === undefined;
    route = key;
    if (!routeIds.has(key)) routeIds.set(key, routeIds.size + 1);
    record({ type: 'navigation', kind: 'route', id: routeIds.get(key), t: now(), initial });
  }

  function rememberHorizontal(node) {
    const target = node ?? doc;
    if (!scrollPositions.has(target)) scrollPositions.set(target, node?.scrollLeft ?? win.scrollX ?? 0);
  }

  function responseScope(element) {
    const ancestors = [];
    for (let node = element?.parentElement; node; node = node.parentElement) ancestors.push(id(node));
    return { id: id(element), ancestors, formId: id(element?.form ?? element?.closest('form')) };
  }

  function controlScope(control) {
    const rootNode = control?.getRootNode?.() ?? doc;
    const controlled = (control?.getAttribute('aria-controls') ?? '').split(/\s+/).filter(Boolean);
    const controlledIds = controlled.map((name) => rootNode.getElementById?.(name) ?? doc.getElementById?.(name))
      .filter((element) => element && !isIgnored(element)).map(id);
    const formId = id(control?.form ?? control?.closest('form'));
    return {
      formId,
      controlledIds,
      submit: Boolean(formId && control?.matches(SUBMIT_CONTROL))
    };
  }

  function controlAt(x, y, origin) {
    const hits = doc.elementsFromPoint(x, y).filter((element) => !isIgnored(element));
    const top = origin ?? hits[0];
    const control = top?.closest(CONTROL_SELECTOR) ?? hits[0]?.closest(CONTROL_SELECTOR);
    const target = control ?? top;
    let near = control ? 0 : 200;
    if (!control) {
      const candidates = root.querySelectorAll(CONTROL_SELECTOR);
      for (const candidate of Array.from(candidates).slice(0, 250)) {
        if (isIgnored(candidate)) continue;
        const rect = candidate.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const dx = Math.max(rect.left - x, x - rect.right, 0);
        const dy = Math.max(rect.top - y, y - rect.bottom, 0);
        near = Math.min(near, Math.hypot(dx, dy));
      }
    }
    return {
      id: id(target),
      interactive: Boolean(control),
      disabled: Boolean(control?.closest(':disabled,[aria-disabled="true"],[inert]')),
      field: Boolean(control?.matches(FIELD_SELECTOR)),
      pointerCursor: Boolean(target && win.getComputedStyle(target).cursor === 'pointer'),
      near,
      ...controlScope(control)
    };
  }

  function listen(target, name, handler) {
    target.addEventListener(name, handler, { capture: true, passive: true });
    listeners.push(() => target.removeEventListener(name, handler, true));
  }

  listen(doc, 'pointermove', (event) => {
    const t = now();
    const down = pressed.get(event.pointerId);
    if (down) {
      down.lastX = event.clientX;
      down.lastY = event.clientY;
    }
    if (t - lastMove < 24 || !eventElement(event)) return;
    lastMove = t;
    record({ type: 'move', t, x: event.clientX, y: event.clientY, dragging: Boolean(event.buttons) });
  });

  listen(doc, 'pointerout', (event) => {
    if (!event.relatedTarget && event.pointerType === 'mouse' && eventElement(event)) {
      record({ type: 'pointerPresence', t: now(), inside: false });
    }
  });
  listen(doc, 'pointerover', (event) => {
    if (!event.relatedTarget && event.pointerType === 'mouse' && eventElement(event)) {
      record({ type: 'pointerPresence', t: now(), inside: true });
    }
  });

  listen(doc, 'pointerdown', (event) => {
    const element = eventElement(event);
    if (event.button !== 0 || !element) return;
    lastNavigation = undefined;
    const { clientX: x, clientY: y } = event;
    const scroller = horizontalScroller(element);
    rememberHorizontal(scroller);
    pressed.set(event.pointerId, {
      press: { t: now(), x, y, pointerType: pointerType(event), ...controlAt(x, y, element) },
      scroller, initialScrollX: scroller?.scrollLeft ?? 0, lastX: x, lastY: y
    });
  });

  function finishPointer(event, cancelled) {
    const down = pressed.get(event.pointerId);
    pressed.delete(event.pointerId);
    if (!down) return;
    const { press, scroller } = down;
    const dx = (cancelled ? down.lastX : event.clientX) - press.x;
    const dy = (cancelled ? down.lastY : event.clientY) - press.y;
    const t = now();
    if (Math.hypot(dx, dy) > 14) {
      record({ type: 'drag', t, startedAt: press.t, dx, dy, pointerType: press.pointerType, cancelled,
        scrollId: id(scroller), scrollDx: Math.abs((scroller?.scrollLeft ?? 0) - down.initialScrollX) });
      return;
    }
    if (cancelled || !eventElement(event) || t - press.t > 650) return;
    record({ ...press, type: 'press', t, selectedText: doc.getSelection()?.isCollapsed === false });
  }

  listen(doc, 'pointerup', (event) => finishPointer(event, false));
  listen(doc, 'pointercancel', (event) => finishPointer(event, true));
  listen(doc, 'click', (event) => {
    const element = eventElement(event);
    if (event.detail !== 0 || !element?.closest(CONTROL_SELECTOR)) return;
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    record({ ...controlAt(x, y, element), type: 'press', t: now(), x, y, selectedText: false });
  });

  rememberHorizontal(null);
  listen(doc, 'wheel', (event) => {
    const element = eventElement(event);
    if (element) rememberHorizontal(horizontalScroller(element));
  });
  listen(doc, 'scroll', (event) => {
    const element = eventElement(event);
    const pageScroll = event.target === doc || event.target === doc.scrollingElement;
    if (pageScroll ? root !== doc : !element) return;
    const target = pageScroll ? doc : element;
    const t = now();
    if (t - (scrollTimes.get(target) ?? -Infinity) < 45) return;
    scrollTimes.set(target, t);
    const x = pageScroll ? win.scrollX : target.scrollLeft;
    const dx = Number.isFinite(x) && scrollPositions.has(target) ? x - scrollPositions.get(target) : 0;
    if (Number.isFinite(x)) scrollPositions.set(target, x);
    record({ type: 'scroll', t, id: id(target), y: pageScroll ? win.scrollY : target.scrollTop,
      x, dx });
  });

  listen(doc, 'keydown', (event) => {
    const element = eventElement(event);
    lastNavigation = undefined;
    if (!element || element.closest(PRIVATE_FIELD)) return;
    const field = element.closest(FIELD_SELECTOR);
    const control = element.closest(CONTROL_SELECTOR);
    const t = now();
    if (field) fieldKeys.set(field, t);
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    let action;
    if (event.key === 'Tab') action = event.shiftKey ? 'tabBackward' : 'tabForward';
    else if (event.key?.startsWith('Arrow') && element.closest(ARROW_WIDGET)) action = 'widgetArrows';
    else if (event.key === 'Escape') action = 'escape';
    else if (event.key === 'Enter') {
      if (field?.matches('textarea,[contenteditable="true"]')) action = 'enterNewline';
      else if (control && (control.form ?? control.closest('form')) && (control.matches(SUBMIT_CONTROL)
        || field?.matches('input:not([type]),input[type="text"],input[type="search"],input[type="email"],input[type="url"],input[type="tel"],input[type="number"]'))) action = 'enterSubmit';
      else if (control) action = 'enterActivate';
    }
    if (action?.startsWith('tab') || action === 'widgetArrows') lastNavigation = { kind: action, t };
    const escapeWidget = action === 'escape' ? element.closest(ESCAPE_WIDGET) : null;
    if (escapeWidget) lastEscape = { widget: escapeWidget, t };
    if (action || event.repeat) record({
      type: 'key-action', t, kind: action, repeat: Boolean(event.repeat), inWidget: Boolean(escapeWidget)
    });
    if (!field) return;
    let kind = null;
    if (event.key === 'Backspace' || event.key === 'Delete') kind = 'delete';
    else if (event.key === 'Enter') kind = 'submit';
    else if (event.key.length === 1) kind = 'insert';
    if (kind) record({ type: 'edit', t, id: id(field), kind });
  });

  listen(doc, 'input', (event) => {
    const field = eventElement(event)?.closest(FIELD_SELECTOR);
    if (!field || field.closest(PRIVATE_FIELD)) return;
    const t = now();
    record({
      type: 'input-edit', t, id: id(field),
      kind: canDetectAutofill && field.matches(':autofill') ? 'autofills' : classifyInput(event.inputType, event.isComposing),
      withoutRecentKey: t - (fieldKeys.get(field) ?? -Infinity) > 400
    });
  });
  listen(doc, 'compositionend', (event) => {
    const field = eventElement(event)?.closest(FIELD_SELECTOR);
    if (field && !field.closest(PRIVATE_FIELD)) record({ type: 'input-edit', t: now(), id: id(field), kind: 'compositionEnds' });
  });
  listen(doc, 'submit', (event) => {
    const form = eventElement(event);
    if (form) record({ type: 'form-submit', t: now(), formId: id(form) });
  });

  for (const [name, type] of [['change', 'progress'], ['invalid', 'invalid'], ['focusin', 'focus']]) {
    listen(doc, name, (event) => {
      const element = eventElement(event);
      if (!element || element.closest(PRIVATE_FIELD)) return;
      const t = now();
      if (type === 'focus') {
        const navigation = lastNavigation && t - lastNavigation.t <= 450 ? lastNavigation.kind : undefined;
        lastNavigation = undefined;
        record({ type, t, id: id(element), dialogId: id(element.closest(DIALOG_SELECTOR)), navigation });
      } else {
        record({ type, t, kind: type === 'invalid' ? 'validation' : 'field-change', ...responseScope(element) });
      }
    });
  }

  listen(doc, 'visibilitychange', () => {
    pressed.clear();
    lastNavigation = undefined;
    lastEscape = undefined;
    record({ type: 'visibility', t: now(), visible: !doc.hidden });
  });

  if (win.location) {
    captureRoute();
    listen(win, 'popstate', captureRoute);
    listen(win, 'hashchange', captureRoute);
    const routeTimer = win.setInterval(captureRoute, 300);
    listeners.push(() => win.clearInterval(routeTimer));
  }

  const mutations = new win.MutationObserver((changes) => {
    const attributes = new Map();
    const notices = new Set();
    const invalid = new Set();
    const responses = [];
    for (const change of changes) {
      const target = elementOf(change.target) ?? elementOf(change.target.parentElement);
      if (!target || isIgnored(target) || target.closest(PRIVATE_FIELD)) continue;
      if (change.type === 'attributes') {
        if (!attributes.has(target)) attributes.set(target, new Map());
        const known = attributes.get(target);
        if (!known.has(change.attributeName)) known.set(change.attributeName, change.oldValue);
        continue;
      }
      const parentNotice = target.closest(NOTICE_SELECTOR);
      if (parentNotice) notices.add(parentNotice);
      if (lastEscape && now() - lastEscape.t <= 700 && Array.from(change.removedNodes ?? []).some((node) =>
        node === lastEscape.widget || elementOf(node)?.contains(lastEscape.widget))) {
        record({ type: 'key-action', kind: 'widgetClosesAfterEscape', t: now() });
        lastEscape = undefined;
      }
      for (const node of change.addedNodes ?? []) {
        const element = elementOf(node);
        if (!element || isIgnored(element)) continue;
        const notice = element.matches(NOTICE_SELECTOR) ? element : element.querySelector(NOTICE_SELECTOR);
        if (notice && !isIgnored(notice)) notices.add(notice);
      }
    }
    for (const [target, changes] of attributes) {
      for (const [name, before] of changes) {
        const value = target.getAttribute(name);
        if (before === value) continue;
        if (target === lastEscape?.widget && now() - lastEscape.t <= 700
          && ((name === 'open' && value === null) || (name === 'hidden' && value !== null)
            || (name === 'aria-expanded' && before === 'true' && value !== 'true'))) {
          record({ type: 'key-action', kind: 'widgetClosesAfterEscape', t: now() });
          lastEscape = undefined;
        }
        if (name === 'hidden') continue;
        if (name === 'aria-invalid') {
          if (value === 'true') invalid.add(target);
          continue;
        }
        if (name === 'aria-busy') {
          if (value === 'true') responses.push({ kind: 'loading-start', ...responseScope(target) });
          else if (before === 'true') responses.push({ kind: 'loading-end', ...responseScope(target) });
        } else if (name === 'disabled' || name === 'aria-disabled') {
          const enabled = !target.closest(':disabled,[aria-disabled="true"],[inert]');
          responses.push({ kind: 'availability', enabled, ...responseScope(target) });
        } else {
          if (name === 'aria-selected') {
            if (value === 'true' && target.matches('[role="tab"]')) {
              record({ type: 'navigation', kind: 'section', t: now(), id: id(target) });
            }
            continue;
          }
          if (name === 'open' && value !== null && target.matches('details')) {
            record({ type: 'navigation', kind: 'section', t: now(), id: id(target) });
          }
          notices.add(target);
        }
      }
    }
    for (const field of invalid) record({ type: 'invalid', t: now(), kind: 'validation', ...responseScope(field) });
    for (const target of notices) responses.push({ kind: 'ui-change', ...responseScope(target) });
    if (responses.length) record({ type: 'response', t: now(), responses });
  });
  mutations.observe(root === doc ? doc.documentElement : root, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['aria-invalid', 'aria-expanded', 'aria-selected', 'aria-busy', 'aria-disabled', 'disabled', 'open', 'hidden']
  });

  return () => {
    mutations.disconnect();
    pressed.clear();
    for (const remove of listeners) remove();
  };
}
