import { safeText } from './scan-policy.js';

const STOP_WORDS = new Set([
  'the', 'for', 'and', 'what', 'how', 'with', 'from', 'help', 'find', 'open',
  'page', 'click', 'please', 'select', 'check', 'my', 'your', 'our', 'this',
  'that', 'here', 'there', 'into', 'onto', 'about', 'want', 'need', 'would',
  'like', 'just', 'can', 'you', 'show', 'give', 'tell', 'make', 'let', 'get',
  'go', 'to', 'of', 'in', 'on', 'at', 'by', 'as', 'is', 'are', 'be', 'do', 'a', 'an', 'me', 'it', 'i'
]);

// Exploratory, comparative, or multi-criteria goals must abstain to System 2.
const EXPLORATORY_GOAL = /\b(cheap|cheapest|expensive|best|worst|better|compare|comparison|recommend|recommended|under\s*\$?\d+|below\s*\$?\d+|less\s+than|more\s+than|between|difference|which|why|summarize|summary|explain|overview|dimensions|cheaper|affordable|budget|smallest|biggest|fastest|top\s+\d+)\b/i;

// Goals explicitly talking about filling/completing/submitting a form.
const FORM_GOAL = /\b(complete|fill|submit|register|registration|sign\s*up|signup|apply|application|form|unblock|finish|checkout|survey|order)\b/i;

const SUBMIT_LABEL = /\b(submit|register|continue|next|save|send|apply|confirm|place\s+order|complete|finish|sign\s*up|create\s+account)\b/i;

const COMPLETION_LANDMARK = /\b(complete|completed|submitted|confirmed|confirmation|thank\s+you|success|succeeded|received|accepted|all\s+set)\b/i;

const FIELD_ROLES = new Set(['textbox', 'combobox', 'checkbox', 'radio']);

const targetKeyOf = (item) => JSON.stringify([item.role, item.label, item.section, item.itemIndex ?? null]);

function stem(token) {
  if (token.length > 4 && token.endsWith('ies')) return token.slice(0, -3) + 'y';
  if (token.length > 4 && /(?:ss|sh|ch|x|z)es$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

const LABEL_STOP = new Set(['the', 'a', 'an', 'of', 'to', 'for', 'and', 'in', 'on']);

function tokenize(text, mode = 'none') {
  const raw = String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const out = [];
  for (const word of raw) {
    if (mode === 'goal' && (word.length < 2 || STOP_WORDS.has(word))) continue;
    if (mode === 'label' && LABEL_STOP.has(word)) continue;
    out.push(stem(word));
  }
  return out;
}

function isField(item) {
  return Boolean(item.fieldType) || FIELD_ROLES.has(item.role);
}

function isPendingRequiredField(item, editedFields, blocked) {
  if (!item || item.state?.disabled || blocked.has(targetKeyOf(item))) return false;
  if (!isField(item)) return false;
  const required = item.state?.required === true;
  const invalid = item.state?.invalid === true;
  const filled = item.state?.filled === true;
  const edited = editedFields.has(item.id);
  if (invalid) return true;
  if (required && !filled && !edited) return true;
  return false;
}

function buildFieldCue(item, submitLabel = '') {
  const hint = item.fieldHint
    ? safeText(item.fieldHint, 155, true)
    : submitLabel
      ? `Fill in ${item.label} first to enable ${submitLabel}.`
      : `Enter the information requested by ${item.label}.`;
  return {
    action: 'click',
    target: item,
    target_label: item.label,
    scroll_direction: item.position === 'above' ? 'up' : 'down',
    instruction: item.role === 'textbox' ? 'Use the ' + item.label + ' field' : 'Select ' + item.label,
    reason: submitLabel ? `Required before ${submitLabel}.` : 'Next required field in this form.',
    ...(item.fieldType ? { fieldHelp: hint } : {}),
    expected: { kind: 'none', label: '' }
  };
}

function buildClickCue(item, reason = '') {
  return {
    action: 'click',
    target: item,
    target_label: item.label,
    scroll_direction: item.position === 'above' ? 'up' : 'down',
    instruction: item.role === 'textbox' ? 'Use the ' + item.label + ' field' : 'Select ' + item.label,
    reason: safeText(reason, 200),
    expected: {
      kind: item.role === 'tab' ? 'activated' : item.state?.expanded === 'false' ? 'expanded' : 'none',
      label: ''
    }
  };
}

/**
 * Group form scopes and identify unambiguous active form targets.
 */
function findFormScopes(items) {
  const byScope = new Map();
  for (const item of items) {
    if (!Number.isInteger(item.scope)) continue;
    const list = byScope.get(item.scope) ?? [];
    list.push(item);
    byScope.set(item.scope, list);
  }
  const forms = [];
  for (const [scope, list] of byScope) {
    const fields = list.filter(isField);
    const submits = list.filter((it) => it.role === 'button' && SUBMIT_LABEL.test(it.label));
    if (fields.length > 0 && (submits.length > 0 || fields.some((f) => f.state?.required || f.state?.invalid))) {
      forms.push({ scope, items: list, fields, submits });
    }
  }
  return forms;
}

/**
 * System 1A: Fast, deterministic real-time annotation reflexes (< 10 ms, 0 LLM calls).
 *
 * Trap 1 guardrails (Precision > Speed):
 * - Abstains (returns null) whenever confidence or margin is not strictly high.
 * - Abstains immediately when bypassSystem1 is set (e.g., after friction or wrong-target).
 * - Abstains on exploratory / comparative / multi-clause goals.
 */
export function system1ACue(goal, context, options = {}) {
  if (options.bypassSystem1) return null;
  const items = Array.isArray(context?.items) ? context.items : [];
  if (!items.length) return null;

  const trimmedGoal = String(goal ?? '').trim();
  if (!trimmedGoal && !options.proactiveFormFocus) return null;

  const rejected = new Set(options.rejected ?? []);
  const editedFields = options.editedFields instanceof Set ? options.editedFields : new Set(options.editedFields ?? []);
  const forms = findFormScopes(items);

  // Strategy 0: Verified post-submit completion reflex (prevents false System 2 fallback on success screen).
  if (options.submittedForm && editedFields.size > 0 && forms.length === 0) {
    const completionHeading = (context?.landmarks ?? []).find((h) => COMPLETION_LANDMARK.test(h));
    if (completionHeading) {
      return {
        cue: {
          action: 'done',
          target: null,
          target_label: '',
          scroll_direction: 'none',
          instruction: 'Check that your goal is complete',
          reason: `Form submitted and "${completionHeading}" is visible.`,
          expected: { kind: 'appears', label: safeText(completionHeading, 100) }
        },
        strategy: 'form_complete',
        confidence: 0.96,
        margin: 1.0,
        reason: `Detected completion landmark "${completionHeading}" after verified submit.`
      };
    }
  }

  // Strategy 1: Sequential intra-form progression (user already edited a field in this document).
  if (editedFields.size > 0 && forms.length > 0) {
    const activeForms = forms.filter((f) => f.fields.some((field) => editedFields.has(field.id)));
    if (activeForms.length === 1) {
      const form = activeForms[0];
      const submitBtn = form.submits[0];
      const nextField = form.fields.find((f) => isPendingRequiredField(f, editedFields, rejected));
      if (nextField) {
        return {
          cue: buildFieldCue(nextField, submitBtn?.state?.disabled ? submitBtn.label : ''),
          strategy: 'form_sequence',
          confidence: 0.96,
          margin: 1.0,
          reason: 'Advancing to next pending required field in active form.'
        };
      }
      const anyInvalid = form.fields.some((f) => f.state?.invalid === true);
      const anyMissingReq = form.fields.some((f) => f.state?.required === true && !f.state?.filled && !editedFields.has(f.id));
      const readySubmit = form.submits.find((b) => !b.state?.disabled && !rejected.has(targetKeyOf(b)));
      if (!anyInvalid && !anyMissingReq && readySubmit) {
        return {
          cue: buildClickCue(readySubmit, 'All required fields in this form are complete.'),
          strategy: 'form_sequence',
          confidence: 0.95,
          margin: 1.0,
          reason: 'All required fields valid; highlighting enabled submit button.'
        };
      }
    }
  }

  // Strategy 2: Form blocker / disabled-submit reflex (e.g., proactive "Show me" or form completion goal).
  if ((options.proactiveFormFocus || FORM_GOAL.test(trimmedGoal)) && !EXPLORATORY_GOAL.test(trimmedGoal)) {
    const candidateForms = forms.filter((f) =>
      f.submits.some((b) => b.state?.disabled) || f.fields.some((field) => isPendingRequiredField(field, editedFields, rejected))
    );
    // Only act if there is a single unambiguous form scope on the page (or exact section match).
    let chosen = candidateForms.length === 1 ? candidateForms[0] : null;
    if (!chosen && candidateForms.length > 1 && trimmedGoal) {
      const goalTokens = new Set(tokenize(trimmedGoal, 'goal'));
      const scoredForms = candidateForms.map((f) => {
        const textTokens = tokenize(f.items.map((i) => `${i.section ?? ''} ${i.label}`).join(' '), 'goal');
        const hits = textTokens.filter((t) => goalTokens.has(t)).length;
        return { f, hits };
      }).sort((a, b) => b.hits - a.hits);
      if (scoredForms[0].hits >= 2 && scoredForms[0].hits - scoredForms[1].hits >= 2) {
        chosen = scoredForms[0].f;
      }
    }
    if (chosen) {
      const disabledSubmit = chosen.submits.find((b) => b.state?.disabled);
      const firstPending = chosen.fields.find((f) => isPendingRequiredField(f, editedFields, rejected));
      if (firstPending) {
        return {
          cue: buildFieldCue(firstPending, disabledSubmit?.label ?? ''),
          strategy: 'form_blocker',
          confidence: 0.94,
          margin: 1.0,
          reason: disabledSubmit
            ? `Unblocking disabled "${disabledSubmit.label}" with first pending required field.`
            : 'Highlighting first pending required field in unambiguous form.'
        };
      }
      const readySubmit = chosen.submits.find((b) => !b.state?.disabled && !rejected.has(targetKeyOf(b)));
      const anyInvalid = chosen.fields.some((f) => f.state?.invalid === true);
      if (readySubmit && !anyInvalid) {
        return {
          cue: buildClickCue(readySubmit, 'Form is ready to submit.'),
          strategy: 'form_blocker',
          confidence: 0.92,
          margin: 1.0,
          reason: 'All required fields satisfied; highlighting enabled submit button.'
        };
      }
    }
  }

  // Strategy 3: High-margin lexical / aria-label match (strict abstention on ambiguity).
  if (!trimmedGoal || EXPLORATORY_GOAL.test(trimmedGoal)) return null;
  // Multi-clause / multi-step sentences ("Check eligibility and apply for a visitor visa...") belong to System 2.
  if (/\band\b|\bthen\b|\bafter\b|\bbefore\b/i.test(trimmedGoal)) return null;

  const goalTokens = [...new Set(tokenize(trimmedGoal, 'goal'))];
  if (goalTokens.length === 0 || goalTokens.length > 5) return null;
  const normalizedGoal = goalTokens.join(' ');

  const scored = [];
  for (const item of items) {
    if (item.state?.disabled || rejected.has(targetKeyOf(item))) continue;
    // Skip textboxes for generic lexical matching unless user explicitly asks to search/type/enter/focus.
    if (item.role === 'textbox' && !/\b(search|type|enter|focus|input|field|box)\b/i.test(trimmedGoal)) continue;
    const labelTokens = [...new Set(tokenize(item.label, 'label'))];
    if (!labelTokens.length) continue;

    const normalizedLabel = labelTokens.join(' ');
    const exactLabel = normalizedLabel === normalizedGoal;
    let matchedCount = 0;
    for (const gt of goalTokens) {
      if (labelTokens.includes(gt)) matchedCount++;
    }
    if (matchedCount === 0) continue;

    const goalCoverage = matchedCount / goalTokens.length;
    const labelPrecision = matchedCount / labelTokens.length;

    // Strict precision gate:
    // Must EITHER be an exact normalized label match, OR match >= 2 distinct content tokens
    // with high precision on the control's own label (prevents 1-word partial false positives
    // like "Open the transcript" matching "Show transcript" or "Download transcript").
    const qualified = exactLabel || (matchedCount >= 2 && labelPrecision >= 0.65 && goalCoverage >= 0.60);
    const visBonus = item.position === 'visible' ? 0.05 : 0;
    const score = (exactLabel ? 0.95 : (goalCoverage * 0.55 + labelPrecision * 0.40)) + visBonus;
    scored.push({ item, score, qualified, exactLabel, matchedCount, labelPrecision, goalCoverage });
  }

  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score);
  const top1 = scored[0];
  const top2 = scored[1];
  const margin = top2 ? top1.score - top2.score : 1.0;

  if (!top1.qualified) return null;
  if (top1.score < 0.78) return null;
  if (top2 && margin < 0.18) return null;

  return {
    cue: buildClickCue(top1.item, `Direct high-confidence match for "${top1.item.label}".`),
    strategy: 'lexical_match',
    confidence: Number(top1.score.toFixed(3)),
    margin: Number(margin.toFixed(3)),
    reason: top1.exactLabel ? 'Exact normalized label match.' : `Matched ${top1.matchedCount} terms with margin ${margin.toFixed(2)}.`
  };
}

/**
 * Compute a lightweight signature of page alerts/errors so System 1B can detect unexpected divergence.
 */
export function alertSignature(context) {
  const alerts = (context?.statuses ?? [])
    .filter((s) => s.kind === 'alert' || s.kind === 'invalid' || s.kind === 'error')
    .map((s) => `${s.scope ?? ''}:${s.kind}:${s.category ?? ''}`)
    .sort();
  return JSON.stringify(alerts);
}

/**
 * Extract grounded follow-up steps from a System 2 response for System 1B micro-plan execution.
 */
export function extractMicroPlan(rawNextSteps, candidates, primaryTargetId = null) {
  if (!Array.isArray(rawNextSteps) || !rawNextSteps.length) return [];
  const byId = new Map((candidates ?? []).map((item) => [item.id, item]));
  const seenIds = new Set(primaryTargetId != null ? [primaryTargetId] : []);
  const steps = [];
  for (const step of rawNextSteps) {
    if (steps.length >= 3) break;
    if (!step || step.action !== 'click') continue;
    const target = byId.get(step.target_element_id);
    if (!target || seenIds.has(target.id)) continue;
    // Allow planning a submit button that is currently disabled (it will become enabled after fields are filled),
    // but skip arbitrary non-submit disabled controls.
    if (target.state?.disabled && !(target.role === 'button' && SUBMIT_LABEL.test(target.label))) continue;
    seenIds.add(target.id);
    steps.push({
      targetId: target.id,
      targetKey: targetKeyOf(target),
      label: target.label,
      role: target.role,
      action: 'click',
      fieldHelp: target.fieldType ? safeText(step.field_help || target.fieldHint || '', 155, true) : '',
      expected: {
        kind: ['expanded', 'activated', 'appears', 'navigated'].includes(step.expected_outcome) ? step.expected_outcome : 'none',
        label: safeText(step.outcome_label)
      }
    });
  }
  return steps;
}

/**
 * Wrap extracted steps with a DOM divergence guard snapshot.
 */
export function createMicroPlan(steps, context) {
  if (!Array.isArray(steps) || !steps.length) return null;
  return {
    documentId: context?.documentId ?? '',
    url: context?.url ?? '',
    alertSig: alertSignature(context),
    dialogCount: context?.dialogCount ?? 0,
    createdAt: Date.now(),
    steps: [...steps]
  };
}

/**
 * System 1B: Advance a cached micro-plan locally (~1 ms, 0 LLM calls) with strict divergence invalidation.
 *
 * Trap 2 guardrails:
 * - Immediately invalidates on friction, wrong-target, navigation, clarification, URL/document change,
 *   unexpected new alerts/validation errors, unexpected new modal/dialog, or missing/disabled targets.
 */
export function advanceMicroPlan(plan, context, options = {}) {
  if (!plan || !Array.isArray(plan.steps) || !plan.steps.length) {
    return { valid: false, reason: 'empty_plan' };
  }
  const trigger = options.trigger ?? '';
  if (['friction', 'wrong-target', 'navigation', 'clarification', 'initial'].includes(trigger)) {
    return { valid: false, reason: `invalidated_by_${trigger}` };
  }
  if ((context?.documentId ?? '') !== plan.documentId || (context?.url ?? '') !== plan.url) {
    return { valid: false, reason: 'document_changed' };
  }
  if (alertSignature(context) !== plan.alertSig) {
    return { valid: false, reason: 'unexpected_alert' };
  }
  if ((context?.dialogCount ?? 0) > (plan.dialogCount ?? 0)) {
    return { valid: false, reason: 'unexpected_dialog' };
  }

  const items = Array.isArray(context?.items) ? context.items : [];
  const rejected = new Set(options.rejected ?? []);
  const editedFields = options.editedFields instanceof Set ? options.editedFields : new Set(options.editedFields ?? []);

  const queue = [...plan.steps];
  while (queue.length > 0) {
    const next = queue.shift();
    if (rejected.has(next.targetKey)) {
      return { valid: false, reason: 'target_rejected' };
    }
    const matches = items.filter((item) => targetKeyOf(item) === next.targetKey);
    const target = matches.length === 1 ? matches[0] : items.find((item) => item.id === next.targetId && item.label === next.label);
    if (!target) {
      return { valid: false, reason: 'target_missing' };
    }
    if (target.state?.disabled) {
      return { valid: false, reason: 'target_disabled' };
    }
    // If a planned textbox was already filled and is valid, skip ahead to the next planned step.
    if (target.role === 'textbox' && (editedFields.has(target.id) || target.state?.filled) && !target.state?.invalid) {
      continue;
    }
    const cue = {
      action: 'click',
      target,
      target_label: target.label,
      scroll_direction: target.position === 'above' ? 'up' : 'down',
      instruction: target.role === 'textbox' ? 'Use the ' + target.label + ' field' : 'Select ' + target.label,
      reason: 'Continuing verified page micro-plan.',
      ...(next.fieldHelp && target.fieldType ? { fieldHelp: next.fieldHelp } : {}),
      expected: next.expected
    };
    const remainingPlan = queue.length > 0 ? { ...plan, steps: queue } : null;
    return { valid: true, cue, remainingPlan };
  }
  return { valid: false, reason: 'plan_exhausted' };
}
