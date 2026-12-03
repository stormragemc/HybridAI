import { classifyAlert, safeText } from './scan-policy.js';

const controls = [
  'a[href]', 'button', 'summary', 'select', 'textarea', 'input:not([type=hidden])',
  '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=checkbox]', '[role=searchbox]',
  '[role=option]', '[role=radio]', 'tp-yt-paper-button'
].join(',');
const landmarks = 'h1,h2,h3,h4,[role=heading],[role=dialog],[role=tabpanel],ytd-engagement-panel-title-header-renderer #title';

export const compact = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
const publicLabel = safeText;
const regions = 'form,section,main,nav,aside,article,details,[role=dialog],[role=region],[role=tabpanel],ytd-watch-metadata,ytd-engagement-panel-section-list-renderer';
const blocked = 'iframe,frame,script,style,template,noscript,object,embed,[hidden],[inert],[aria-hidden=true],[data-friction-ignore],[aria-label="Advertisement"],[data-ad-slot]';
const sensitive = 'input[type=password],input[autocomplete^=cc-],input[autocomplete=one-time-code]';
const challenge = 'iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare.com"],#challenge-form,[data-sitekey]';
const signals = '[role=alert],[role=status],[aria-live],[aria-busy=true],:invalid';
const BIG = { nodes: 3600, controls: 260, ms: 100 };
const SMALL = { nodes: 650, controls: 90, ms: 22 };

function* walk(root, budget, skip = blocked) {
  if (!root) return;
  const start = performance.now();
  let node = root;
  for (let count = 0; node && count < budget.nodes && performance.now() - start < budget.ms; count++) {
    const omitted = node.matches(skip);
    if (!omitted) yield node;
    if (!omitted && node.firstElementChild) {
      node = node.firstElementChild;
      continue;
    }
    while (node && node !== root && !node.nextElementSibling) node = node.parentElement;
    node = node && node !== root ? node.nextElementSibling : null;
  }
}

function permitted(node) {
  if (node.closest(blocked) || node.matches(sensitive)) return false;
  const owner = node.form;
  const href = node.getAttribute('href') ?? node.getAttribute('formaction') ?? owner?.getAttribute('action');
  if (node.hasAttribute('download')) return false;
  if (href == null) return true;
  try {
    const destination = new URL(href, location.href);
    return destination.origin === location.origin && /^https?:$/.test(destination.protocol)
      && !destination.username && !destination.password;
  } catch {
    return false;
  }
}

function shortText(node) {
  if (!node) return '';
  const iterator = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let child = iterator.nextNode(), n = 0; child && n < 20 && text.length < 160; child = iterator.nextNode(), n++) {
    if (!child.parentElement?.closest('script,style,template,[contenteditable=true],[data-friction-ignore]')) {
      text += child.data.slice(0, 160 - text.length) + ' ';
    }
  }
  return text;
}
export const controlKey = ({ role, label, section, itemIndex }) => JSON.stringify([role, label, section, itemIndex ?? null]);

function roleOf(node) {
  if (node.matches('[role=searchbox]')) return 'textbox';
  if (node.hasAttribute('role')) return node.getAttribute('role');
  if (node.matches('a')) return 'link';
  if (node.matches('select')) return 'combobox';
  if (node.matches('input[type=checkbox],input[type=radio]')) return node.type;
  if (node.matches('textarea,input:not([type=button],[type=submit],[type=reset])')) return 'textbox';
  return 'button';
}

function accessibleName(node) {
  const labelledBy = node.getAttribute('aria-labelledby')?.split(/\s+/)
    .map((id) => shortText(document.getElementById(id))).filter(Boolean).join(' ');
  return publicLabel(node.getAttribute('aria-label') || labelledBy
    || Array.from(node.labels ?? []).map(shortText).join(' ')
    || node.getAttribute('title') || node.getAttribute('placeholder'));
}

function labelOf(node) {
  const name = accessibleName(node);
  if (name) return name;
  if (node.matches('input[type=submit],input[type=button],input[type=reset]')) return publicLabel(node.value);
  if (node.matches('input,textarea,select,[contenteditable=true]')) return '';
  return publicLabel(shortText(node));
}

function fieldDetails(node) {
  if (!node.matches('input,textarea,select') || (node instanceof HTMLInputElement
    && !['text', 'email', 'tel', 'url', 'search', 'date', 'number', 'month', 'time', 'file'].includes(node.type))) return {};
  const hint = (node.getAttribute('aria-describedby') ?? '').split(/\s+/).slice(0, 4)
    .map((id) => document.getElementById(id))
    .filter((element) => element && !element.matches('[role=alert],[role=status],[aria-live]'))
    .map(shortText).join(' ');
  return { fieldType: node.localName === 'input' ? node.type : node.localName, fieldHint: publicLabel(hint, 100, true) };
}

function sectionOf(node) {
  const area = node.form || node.closest(regions);
  if (!area) return '';
  return publicLabel(area.getAttribute('aria-label')
    || shortText([...walk(area, { nodes: 65, ms: 3 })].find((child) => child.matches('h1,h2,h3,h4,legend,[role=heading],#title'))));
}

export function visibleRect(node, inViewport = true) {
  if (!node?.isConnected || node.closest('[hidden],[inert],[aria-hidden=true],input[type=hidden]')) return null;
  const rect = node.getBoundingClientRect();
  if (rect.width < 5 || rect.height < 5) return null;
  if (inViewport && (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight)) return null;
  const styles = getComputedStyle(node);
  return styles.visibility !== 'hidden' && Number(styles.opacity) !== 0 ? rect : null;
}

export function coveringElement(node, rect) {
  const x = Math.max(0, Math.min(innerWidth - 1, (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2));
  const y = Math.max(0, Math.min(innerHeight - 1, (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2));
  const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)];
  const hit = stack.find((el) => el && el.id !== 'gemini-visual-guide-host' && !el.closest?.('[data-friction-ignore]'));
  return hit && hit !== node && !node.contains(hit) ? hit : null;
}

export function stateOf(node) {
  if (!node) return {};
  const details = node.matches('summary') ? node.closest('details') : null;
  const fillable = node.matches('input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset],[type=hidden]),textarea,select');
  return {
    disabled: node.matches(':disabled,[aria-disabled=true],[readonly]'),
    invalid: node.matches('[aria-invalid=true],:invalid'),
    busy: Boolean(node.closest('[aria-busy=true]')),
    required: node.matches('[required],[aria-required=true]'),
    filled: fillable ? String(node.value ?? '').trim().length > 0 : null,
    expanded: details ? String(details.open) : node.getAttribute('aria-expanded') ?? disclosureState(node),
    selected: node.getAttribute('aria-selected') ?? node.getAttribute('aria-pressed'),
    checked: node.getAttribute('aria-checked') ?? (typeof node.checked === 'boolean' ? String(node.checked) : null)
  };
}

function disclosureState(node) {
  if (!node.matches('#expand')) return null;
  const inlineExpander = node.closest('ytd-text-inline-expander');
  return inlineExpander ? String(inlineExpander.hasAttribute('is-expanded'))
    : node.closest('tp-yt-paper-expander')?.getAttribute('aria-expanded') ?? null;
}

export function createPageContext(isOwnElement, getItemIndex) {
  const ids = new WeakMap();
  const scopeIds = new WeakMap();
  const alerts = new WeakMap();
  const handles = new Map();
  const indexed = new Map();
  const dirty = new Set();
  const inspected = new Set();
  let priorityArea = null;
  let sequence = 0;
  let scopeSequence = 0;
  let alertSequence = 0;
  let initialized = false;
  let href = '';
  let includeOrdinals = false;

  function scopeId(node) {
    const area = node.form || node.closest(regions) || document.body;
    if (!scopeIds.has(area)) scopeIds.set(area, ++scopeSequence);
    return scopeIds.get(area);
  }

  function read(node, cached) {
    if (!node?.isConnected || isOwnElement(node) || !permitted(node)) return null;
    const rect = visibleRect(node, false);
    if (!rect) return null;
    const label = cached?.label ?? labelOf(node);
    if (!label) return null;
    if (!ids.has(node)) ids.set(node, ++sequence);
    return {
      id: ids.get(node), label, role: cached?.role ?? roleOf(node), section: cached?.section ?? sectionOf(node), scope: scopeId(node),
      itemIndex: includeOrdinals ? getItemIndex(node) : null, state: stateOf(node), ...fieldDetails(node),
      position: rect.bottom <= 0 ? 'above' : rect.top >= innerHeight ? 'below' : 'visible',
      distance: Math.max(0, -rect.bottom, rect.top - innerHeight)
    };
  }

  function region(node) {
    const element = node instanceof Element ? node : node?.parentElement;
    if (!element || isOwnElement(element) || element.closest(blocked)) return null;
    return element.closest(regions) || (element === document.body ? document.body : element);
  }

  function invalidate(node, { priority = false } = {}) {
    const area = region(node);
    if (area && priority) priorityArea = area;
    else if (area && dirty.size < 12) dirty.add(area);
    return area;
  }

  function scan(roots, budget) {
    let count = 0;
    const started = performance.now();
    for (const root of roots) {
      if (performance.now() - started >= budget.ms || count >= budget.controls) break;
      for (const node of walk(root, { ...budget, ms: budget.ms - (performance.now() - started) })) {
        if (node.matches(landmarks + ',' + signals) && inspected.size < 350) inspected.add(node);
        if (!node.matches(controls)) continue;
        const item = read(node);
        if (!item) continue;
        if (handles.size < BIG.controls || handles.has(item.id)) {
          handles.set(item.id, node);
          indexed.set(item.id, item);
        }
        if (++count >= budget.controls) break;
      }
    }
  }

  function security() {
    // Structural markers are hints. Only a visible marker counts.
    const hasVisible = (selector) => {
      let count = 0;
      for (const node of document.querySelectorAll(selector)) {
        if (visibleRect(node)) return true;
        if (++count >= 32) break;
      }
      return false;
    };
    return { challenge: hasVisible(challenge), sensitive: hasVisible(sensitive) };
  }

  function visibleNodes(selector) {
    return [...inspected].filter((node) => node.matches(selector) && visibleRect(node));
  }

  function collect(useOrdinals, { activate = false, reveal = false } = {}) {
    includeOrdinals = Boolean(useOrdinals);
    const full = !initialized || href !== location.href;
    const policy = security();
    if (policy.challenge) {
      clear();
      return { items: [], landmarks: [], security: policy, scan: 'blocked' };
    }
    if (full) {
      clear();
      initialized = true;
      href = location.href;
      const search = document.querySelector('[role=search],input[type=search],ytd-masthead');
      const visibleRegions = [search, document.elementFromPoint(innerWidth / 2, innerHeight / 2), document.querySelector('main')];
      const roots = [...new Set(visibleRegions.map(region).filter(Boolean).concat(document.body || document.documentElement))];
      scan(roots, BIG);
    } else if (priorityArea || dirty.size || reveal) {
      for (const [id, node] of handles) {
        if (!node.isConnected) {
          handles.delete(id);
          indexed.delete(id);
        }
      }
      for (const node of inspected) if (!node.isConnected) inspected.delete(node);
      const roots = [priorityArea, reveal && region(document.elementFromPoint(innerWidth / 2, innerHeight / 2)), ...dirty];
      scan([...new Set(roots.filter((node) => node?.isConnected))], SMALL);
      priorityArea = null;
      dirty.clear();
    }
    const stage = full ? 'big' : 'small';
    if (activate) return { security: policy, scan: stage, count: handles.size };
    const items = [...handles].map(([id, node]) => read(node, indexed.get(id))).filter((item) => item && item.distance <= 3600);
    const statuses = visibleNodes('[role=alert],[role=status],[aria-busy=true]').slice(0, 12).map((node) => {
      const scope = scopeId(node);
      if (node.matches('[aria-busy=true]')) return { scope, kind: 'busy' };
      if (!node.matches('[role=alert]')) return { scope, kind: 'status' };
      const text = shortText(node);
      if (alerts.get(node)?.text !== text) {
        alerts.set(node, { text, category: classifyAlert(text), revision: ++alertSequence });
      }
      const { category, revision } = alerts.get(node);
      return { scope, kind: 'alert', category, revision };
    });
    const headings = visibleNodes(landmarks).slice(0, 24);
    const labels = headings.map((node) => accessibleName(node) || (node.matches('[role=dialog],[role=tabpanel]')
      ? publicLabel(shortText([...walk(node, { nodes: 45, ms: 2 })].find((child) => child.matches('h1,h2,h3,[role=heading]'))))
      : publicLabel(shortText(node))));
    return { items, statuses, dialogCount: visibleDialogs().length, landmarks: [...new Set(labels.filter(Boolean))], security: policy, scan: stage };
  }

  function locate(target, rebind = true) {
    if (!target) return null;
    const node = handles.get(target.id);
    const key = controlKey(target);
    if (node?.isConnected && permitted(node)) {
      if (!rebind || controlKey(read(node) ?? {}) === key) return node;
    }
    if (!rebind) return null;
    const root = region(node?.parentElement) || document.body;
    let match;
    for (const candidate of walk(root, SMALL)) {
      if (!candidate.matches(controls) || controlKey(read(candidate) ?? {}) !== key) continue;
      if (match) return null;
      match = candidate;
    }
    if (match) handles.set(target.id, match);
    return match ?? null;
  }

  function evidence(text, scope) {
    const expected = compact(text).toLowerCase();
    if (!expected) return false;
    const root = scope || document.body;
    for (const node of walk(root, SMALL)) {
      if (node.matches(landmarks + ',' + signals + ',' + controls) && visibleRect(node)
        && (accessibleName(node) || publicLabel(shortText(node))).toLowerCase() === expected) return true;
    }
    return false;
  }

  function currentAlerts(scope) {
    if (!scope) return [];
    const messages = [];
    for (const node of walk(scope, SMALL)) {
      if (node.matches('[role=alert],[aria-invalid=true]') && visibleRect(node)) {
        // Use the node and a bounded local label to compare changes. This never leaves the content script.
        messages.push(node.matches('[role=alert]') ? publicLabel(shortText(node)) : controlKey(read(node) ?? {}));
        if (messages.length >= 8) break;
      }
    }
    return messages.filter(Boolean);
  }

  function visibleDialogs() {
    const labels = [];
    for (const node of walk(document.body, SMALL)) {
      if (node.matches('[role=dialog],dialog') && visibleRect(node)) {
        labels.push(accessibleName(node) || sectionOf(node));
        if (labels.length >= 8) break;
      }
    }
    return labels.filter(Boolean);
  }

  function clear() {
    initialized = false;
    priorityArea = null;
    handles.clear();
    indexed.clear();
    dirty.clear();
    inspected.clear();
  }

  return { collect, invalidate, locate, hasVisibleLabel: evidence, visibleDialogs, currentAlerts, region, security, clear };
}
