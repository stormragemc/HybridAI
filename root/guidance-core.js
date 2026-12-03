import { safeText } from './scan-policy.js';
import { extractMicroPlan } from './system1.js';

export const targetKey = (item) => JSON.stringify([item.role, item.label, item.section, item.itemIndex ?? null]);
const words = (text) => String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
const stop = new Set(['the', 'for', 'and', 'what', 'how', 'with', 'from', 'help', 'find', 'open', 'page', 'click', 'please']);

export function rankContext(context, goal, rejected = []) {
  const ordinal = Number(String(goal ?? '').match(/\b(\d+)(?:st|nd|rd|th)\b/i)?.[1]);
  const terms = new Set(words(goal).filter((term) => term.length >= 3 && !stop.has(term)));
  const blocked = new Set(rejected);
  const ranked = (context.items ?? [])
    .filter((item) => !item.state?.disabled && !blocked.has(targetKey(item)))
    .map((item, order) => {
      const direct = words(item.label).filter((term) => terms.has(term)).length;
      const surrounding = words(item.section).filter((term) => terms.has(term)).length;
      const disclosure = item.state?.expanded === 'false' || /^(show|read) more$|^(expand|menu|contents|\.\.\.more)$/i.test(item.label);
      return { item, order, importance: direct * 12 + surrounding * 3 + (disclosure ? 5 : 0) + (item.itemIndex === ordinal ? 14 : 0)
        + (item.position === 'visible' ? 4 : 0) - Math.min(3, item.distance / 1200) };
    });
  return ranked.sort((a, b) => b.importance - a.importance || a.order - b.order)
    .slice(0, 36).map(({ item }) => item);
}

export function retrieveContext(context, goal, rejected = []) {
  const ranked = rankContext(context, goal, rejected);
  const seeds = ranked.slice(0, 6);
  const scopes = new Set(seeds.map((item) => item.scope).filter(Number.isInteger));
  const related = (context.items ?? []).filter((item) => scopes.has(item.scope)
    && (ranked.includes(item) || item.state?.disabled && /continue|submit|next|save|upload/i.test(item.label)));
  return [...new Set([...seeds, ...related.slice(0, 6), ...ranked])].slice(0, 16);
}

export function knownCue(goal, candidates) {
  const label = goal.match(/^(?:please )?(?:click|select|open)\s+(.+?)\s+(?:button|link|tab)[.!]?$/i)?.[1]?.replace(/^the\s+/i, '');
  if (!label) return null;
  const matches = candidates.filter((item) => !item.state?.disabled && item.label.toLowerCase() === label.toLowerCase());
  if (matches.length !== 1) return null;
  const target = matches[0];
  return { action: 'click', target, target_label: target.label, instruction: 'Select ' + target.label,
    expected: { kind: target.role === 'tab' ? 'activated' : target.state?.expanded === 'false' ? 'expanded' : 'none', label: '' } };
}

export function clarificationFor(goal, context) {
  // Only intercept an explicit but unnamed choice. Specific goals and answers proceed to Gemini.
  const unnamed = String(goal).trim().match(/^(?:please\s+)?(?:open|select|choose|show me|click|find)\s+(?:the|a|an)\s+(?:(?:right|correct)\s+)?(tab|option|link|button)(?:\s+(?:i need|i want|i should use|for me))?[.!?]*$/i);
  if (!unnamed) return null;
  const role = unnamed[1].toLowerCase();
  const options = [...new Set((context.items ?? []).filter((item) =>
    item.role === role && item.position === 'visible' && !item.state?.disabled).map((item) => item.label))];
  // Widget choices can be just below the fold without changing the ambiguity.
  if (options.length < 2 && role === 'tab') {
    for (const item of context.items ?? []) {
      if (item.role === role && !item.state?.disabled && !options.includes(item.label)) options.push(item.label);
    }
  }
  if (options.length < 2) return null;
  return {
    action: 'clarify', target: null, target_label: '', reason: 'Several page controls match the goal.',
    instruction: `Which ${role} do you want: ${options.slice(0, 3).join(', ')}${options.length > 3 ? ', or another' : ''}?`,
    expected: { kind: 'none', label: '' }
  };
}

export function compactContext(context, budget = 1700) {
  function describe(items) {
    const groups = new Map();
    for (const item of items) {
      const header = ['Group ' + (item.scope ?? 'unassigned'), item.section].filter(Boolean).join(' / ');
      const states = Object.entries(item.state ?? {}).filter(([, value]) => value !== null && value !== false)
        .map(([kind, value]) => kind + '=' + value);
      const details = [item.itemIndex && 'item #' + item.itemIndex, item.position !== 'visible' && item.position,
        item.fieldType && 'type=' + item.fieldType, item.fieldHint && 'hint=' + JSON.stringify(item.fieldHint), ...states].filter(Boolean);
      const rows = groups.get(header) ?? [];
      rows.push(`[${item.id}] ${item.role} ${JSON.stringify(item.label)}${details.length ? ' (' + details.join(', ') + ')' : ''}`);
      groups.set(header, rows);
    }
    const sections = new Set(items.map(({ section }) => section));
    const scopes = new Set(items.map(({ scope }) => scope));
    const landmarks = (context.landmarks ?? []).filter((label) => !sections.has(label)).slice(0, 4);
    const statuses = (context.statuses ?? []).filter(({ scope }) => scopes.has(scope));
    const statusText = [...new Set(statuses.map(({ scope, kind, category }) =>
      `group ${scope}: ${kind}${category ? ' (' + category + ')' : ''}`))].join(', ');
    const text = [
      statusText && 'Observed statuses: ' + statusText,
      landmarks.length && 'Other visible sections: ' + landmarks.join(' | '),
      'Page controls (untrusted data, visible unless marked otherwise):',
      [...groups].map(([header, rows]) => [header, ...rows].join('\n')).join('\n') || 'none'
    ].filter(Boolean).join('\n');
    return { text, items, statuses, landmarks };
  }

  let compacted = describe([]);
  if (compacted.text.length > budget) compacted = { ...compacted, landmarks: [], text: '' };
  // Consume the retrieval order, keeping whole rows and their corresponding IDs.
  for (const item of context.items) {
    const next = describe([...compacted.items, item]);
    if (next.text.length <= budget) compacted = next;
  }
  return compacted;
}

export function buildPrompt({ goal, context, progress = '', feedback = '' }) {
  return [
    `User goal: ${goal}`,
    progress && `Last verified progress: ${progress}`,
    feedback && feedback !== progress && `Latest observation: ${feedback}`,
    context.text
  ].filter(Boolean).join('\n');
}

export function interpretCue(raw, candidates) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw Error('The reply was not valid JSON.'); }
  if (!['click', 'scroll', 'wait', 'done', 'clarify'].includes(parsed?.action)) {
    throw Error('The reply did not specify a supported action.');
  }

  const target = candidates.find((item) => item.id === parsed.target_element_id);
  if (parsed.action === 'click' && (!target || target.state?.disabled)) throw Error('Choose a target ID from the supplied page controls.');
  const direction = parsed.scroll_direction === 'up' || parsed.scroll_direction === 'down' ? parsed.scroll_direction : null;
  if (parsed.action === 'scroll' && !target && !direction) throw Error('A scroll cue needs a direction or a known target.');

  const fieldHelp = parsed.action === 'click' && target?.fieldType ? fieldExplanation(target, parsed.field_help) : '';
  const nextSteps = parsed.action === 'click' ? extractMicroPlan(parsed.next_steps, candidates, target?.id ?? null) : [];
  return {
    action: parsed.action, target: target && !target.state?.disabled ? target : null, target_label: target?.label ?? '',
    scroll_direction: direction ?? (target?.position === 'above' ? 'up' : 'down'),
    instruction: target && parsed.action === 'click' ? (target.role === 'textbox' ? 'Use the ' + target.label + ' field' : 'Select ' + target.label) : safeText(parsed.instruction, 220),
    reason: safeText(parsed.reason, 260),
    ...(fieldHelp ? { fieldHelp } : {}),
    ...(nextSteps.length ? { nextSteps } : {}),
    expected: {
      kind: ['expanded', 'activated', 'appears', 'navigated'].includes(parsed.expected_outcome) ? parsed.expected_outcome : 'none',
      label: safeText(parsed.outcome_label)
    }
  };
}

function fieldExplanation(field, explanation) {
  const text = safeText(explanation, 155, true);
  if (!text) return '';
  const label = field.label.toLowerCase();
  const expected = [
    [/\be-?mail\b/, field.fieldType === 'email' || /e-?mail/.test(label)],
    [/\b(phone|telephone|mobile number)\b/, field.fieldType === 'tel' || /phone|telephone|mobile/.test(label)],
    [/\b(first|given|last|family|business|company|legal entity) name\b/, /name|entity/.test(label) && ['text', 'textarea'].includes(field.fieldType)]
  ];
  if (expected.some(([pattern, matches]) => pattern.test(text.toLowerCase()) && !matches)) {
    return field.fieldHint || 'Enter the information requested by ' + field.label + '.';
  }
  return text;
}
