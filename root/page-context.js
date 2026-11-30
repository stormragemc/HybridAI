const controls = [
  'a[href]', 'button', 'summary', 'select', 'textarea', 'input:not([type=hidden])',
  '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=checkbox]',
  '[role=option]', '[role=radio]', 'tp-yt-paper-button'
].join(',');
const landmarks = 'h1,h2,h3,h4,[role=heading],[role=dialog],[role=tabpanel],ytd-engagement-panel-title-header-renderer #title';

export const compact = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
const publicLabel = (text) => compact(text)
  .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email]')
  .replace(/\b\d{6,}\b/g, '[number]');
export const controlKey = ({ role, label, section, itemIndex }) => JSON.stringify([role, label, section, itemIndex ?? null]);

function roleOf(node) {
  if (node.hasAttribute('role')) return node.getAttribute('role');
  if (node.matches('a')) return 'link';
  if (node.matches('select')) return 'combobox';
  if (node.matches('input[type=checkbox],input[type=radio]')) return node.type;
  if (node.matches('textarea,input:not([type=button],[type=submit],[type=reset])')) return 'textbox';
  return 'button';
}

function accessibleName(node) {
  const labelledBy = node.getAttribute('aria-labelledby')?.split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent).filter(Boolean).join(' ');
  return publicLabel(node.getAttribute('aria-label') || labelledBy
    || Array.from(node.labels ?? []).map((label) => label.textContent).join(' ')
    || node.getAttribute('title') || node.getAttribute('placeholder'));
}

function labelOf(node) {
  const name = accessibleName(node);
  if (name) return name;
  if (node.matches('input,textarea,select,[contenteditable=true]')) return '';
  return publicLabel(node.innerText);
}

function sectionOf(node) {
  const area = node.closest('form,section,nav,aside,[role=dialog],[role=region],ytd-engagement-panel-section-list-renderer');
  if (!area) return '';
  return publicLabel(area.getAttribute('aria-label')
    || area.querySelector('h1,h2,h3,h4,legend,[role=heading],#title')?.textContent);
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
  const hit = document.elementFromPoint(x, y);
  return hit && hit !== node && !node.contains(hit) ? hit : null;
}

export function stateOf(node) {
  if (!node) return {};
  const details = node.matches('summary') ? node.closest('details') : null;
  return {
    disabled: node.matches(':disabled,[aria-disabled=true],[readonly]'),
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
  const snapshots = new Map();
  let sequence = 0;
  let includeOrdinals = false;

  function read(node) {
    const rect = visibleRect(node, false);
    if (!rect || isOwnElement(node)) return null;
    const label = labelOf(node);
    if (!label) return null;
    if (!ids.has(node)) ids.set(node, ++sequence);
    return {
      id: ids.get(node), label, role: roleOf(node), section: sectionOf(node),
      itemIndex: includeOrdinals ? getItemIndex(node) : null, state: stateOf(node),
      position: rect.bottom <= 0 ? 'above' : rect.top >= innerHeight ? 'below' : 'visible',
      distance: Math.max(0, -rect.bottom, rect.top - innerHeight)
    };
  }

  function locate(target) {
    if (!target) return null;
    const registry = snapshots.get(target.id);
    if (registry?.isConnected && controlKey(read(registry) ?? {}) === controlKey(target)) return registry;
    const key = controlKey(target);
    const matches = [];
    for (const node of document.querySelectorAll(controls)) {
      if (controlKey(read(node) ?? {}) !== key) continue;
      matches.push(node);
      if (matches.length > 1) return null;
    }
    if (matches.length) snapshots.set(target.id, matches[0]);
    return matches[0] ?? null;
  }

  function visibleLabels() {
    const labels = [];
    for (const node of document.querySelectorAll(landmarks)) {
      if (!visibleRect(node) || isOwnElement(node)) continue;
      const label = accessibleName(node) || (node.matches('[role=dialog],[role=tabpanel]')
        ? publicLabel(node.querySelector('h1,h2,h3,[role=heading]')?.innerText)
        : publicLabel(node.innerText));
      if (label && !labels.includes(label)) labels.push(label);
      if (labels.length >= 28) break;
    }
    return labels;
  }

  function collect(useOrdinals) {
    includeOrdinals = Boolean(useOrdinals);
    // Keep previous handles around while a response is in flight, then discard obsolete handles.
    const items = [];
    const next = new Map();
    for (const node of Array.from(document.querySelectorAll(controls)).slice(0, 900)) {
      const item = read(node);
      if (item && item.distance <= 3600) {
        items.push(item);
        next.set(item.id, node);
      }
    }
    snapshots.clear();
    for (const [id, node] of next) snapshots.set(id, node);
    return { items, landmarks: visibleLabels() };
  }

  function hasVisibleLabel(text) {
    const expected = compact(text).toLowerCase();
    if (!expected) return false;
    if (visibleLabels().some((label) => label.toLowerCase() === expected)) return true;
    return Array.from(document.querySelectorAll(controls)).some((node) =>
      !isOwnElement(node) && Boolean(visibleRect(node)) && labelOf(node).toLowerCase() === expected);
  }

  function visibleDialogs() {
    return Array.from(document.querySelectorAll('dialog,[role=dialog]')).filter((node) =>
      !isOwnElement(node) && Boolean(visibleRect(node)))
      .map((node) => accessibleName(node) || publicLabel(node.querySelector('h1,h2,h3,[role=heading]')?.innerText))
      .filter(Boolean);
  }

  return { collect, locate, hasVisibleLabel, visibleDialogs };
}
