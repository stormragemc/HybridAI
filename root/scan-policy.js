export const BLOCKED_SITES_KEY = 'firelensBlockedSites';

export function siteFor(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed : null;
  } catch {
    return null;
  }
}

export function isSiteBlocked(hostname, entries = []) {
  return Array.isArray(entries) && entries.some((entry) => typeof entry === 'string'
    && (hostname === entry || hostname.endsWith('.' + entry)));
}

export function normalizeSites(input) {
  return [...new Set(input.split(/[\s,]+/).map((value) => value.toLowerCase().replace(/^\.+|\.+$/g, ''))
    .filter((value) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(value)))].slice(0, 200);
}

const unsafeText = /ignore.{0,35}(instructions?|prompt)|system\s+(?:prompt|message)|developer\s+message|(?:password|secret|token|api key)\s*[:=]|(?:send|upload|reveal|exfiltrate)\b.{0,28}\b(?:secrets?|credentials?|passwords?|tokens?)\b/i;

export function safeText(value, max = 100, strict = false) {
  const text = typeof value === 'string' ? value.slice(0, Math.max(2048, max)).replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ') : '';
  if (unsafeText.test(text)) return '';
  let filtered = text
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>]+|\b(?:javascript|data|file):[^\s<>]+/gi, '[link]')
    .replace(/[\p{L}0-9._%+-]+@[\p{L}0-9.-]+\.[\p{L}]{2,}/gu, '[email]')
    .replace(/\b[\w-][\w .-]{0,48}\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|jpe?g|png|zip|exe|js)\b/gi, '[file]')
    .replace(/\+?\d(?:[\s().-]*\d){5,}/g, '[number]')
    .replace(/\b[a-z0-9_+/-]{24,}={0,2}\b/gi, '[redacted]');
  if (strict) {
    filtered = filtered
      .replace(/["“][^"”]+["”]/g, '[redacted]')
      .replace(/\b\d{1,6}\s+(?:[\p{L}.-]+\s+){1,5}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr)\b/giu, '[address]');
  }
  return filtered.replace(/\s+/g, ' ').trim().slice(0, max);
}

const roles = new Set(['button', 'link', 'textbox', 'combobox', 'tab', 'menuitem', 'checkbox', 'option', 'radio']);
const fieldTypes = new Set(['text', 'email', 'tel', 'url', 'search', 'date', 'number', 'month', 'time', 'file', 'textarea', 'select']);
const stateKeys = ['disabled', 'expanded', 'selected', 'checked', 'invalid', 'busy', 'required'];
const alertPatterns = [
  ['file size limit', /file.{0,24}(too (large|big)|size limit|exceeds)|maximum file size/i],
  ['unsupported file type', /unsupported (file|format)|file (type|format).{0,24}(invalid|unsupported|not supported|not allowed)/i],
  ['required field', /required field|field is required|must be filled/i],
  ['invalid field format', /invalid (format|date|email|number)|incorrect format/i],
  ['retry requested', /try again|please retry/i]
];

export function classifyAlert(text) {
  return alertPatterns.find(([, pattern]) => pattern.test(text))?.[0];
}

export function projectContext(context, candidates, cloudEligible) {
  const scrub = (value, max) => safeText(value, max, cloudEligible);
  const items = candidates.map((item) => ({
    id: item.id,
    role: roles.has(item.role) ? item.role : 'button',
    label: scrub(item.label, 80),
    section: scrub(item.section, 64),
    itemIndex: Number.isInteger(item.itemIndex) ? item.itemIndex : null,
    scope: Number.isInteger(item.scope) ? item.scope : null,
    position: ['visible', 'above', 'below'].includes(item.position) ? item.position : 'visible',
    ...(fieldTypes.has(item.fieldType) ? { fieldType: item.fieldType, fieldHint: scrub(item.fieldHint, 74) } : {}),
    state: Object.fromEntries(stateKeys.filter((key) => [true, false, 'true', 'false'].includes(item.state?.[key]))
      .map((key) => [key, item.state[key]]))
  })).filter((item) => item.label);
  const scopes = new Set(items.map((item) => item.scope));
  return {
    items,
    statuses: (context.statuses ?? []).filter(({ scope, kind }) => scopes.has(scope)
      && ['alert', 'status', 'busy'].includes(kind)).slice(0, 6).map(({ scope, kind, category }) => ({
      scope, kind, ...(kind === 'alert' && alertPatterns.some(([name]) => name === category) ? { category } : {})
    })),
    landmarks: (context.landmarks ?? []).slice(0, 8).map((item) => scrub(item, 64)).filter(Boolean)
  };
}

export function stateFingerprint(context, candidates, localStatuses = []) {
  const semantic = candidates.map(({ role, label, section, scope, itemIndex, fieldType, fieldHint, state }) =>
    JSON.stringify([role, label, section, scope, itemIndex, fieldType, fieldHint, state])).sort();
  const scopes = new Set(candidates.map(({ scope }) => scope));
  const alertRevisions = localStatuses.filter(({ scope, kind, revision }) => scopes.has(scope)
    && kind === 'alert' && Number.isSafeInteger(revision)).map(({ scope, revision }) => [scope, revision]).sort();
  return JSON.stringify([(context.landmarks ?? []).slice().sort(),
    (context.statuses ?? []).map((state) => JSON.stringify(state)).sort(), semantic, alertRevisions]);
}
