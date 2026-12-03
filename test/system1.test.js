import assert from 'node:assert/strict';
import test from 'node:test';
import { interpretCue } from '../root/guidance-core.js';
import { advanceMicroPlan, createMicroPlan, extractMicroPlan, system1ACue } from '../root/system1.js';

const practiceFormContext = (overrides = {}) => ({
  documentId: 'doc-form',
  url: 'https://firelens-practice.vercel.app/',
  dialogCount: 0,
  statuses: [],
  items: [
    {
      id: 1, scope: 1, section: 'Business registration', role: 'textbox', label: 'Legal business name',
      fieldType: 'text', fieldHint: 'Enter the full name of the business.', position: 'visible', distance: 0,
      state: { required: true, filled: false, invalid: true, disabled: false, ...(overrides.nameState ?? {}) }
    },
    {
      id: 2, scope: 1, section: 'Business registration', role: 'textbox', label: 'Contact email',
      fieldType: 'email', fieldHint: 'Use the email address for correspondence.', position: 'visible', distance: 0,
      state: { required: true, filled: false, invalid: true, disabled: false, ...(overrides.emailState ?? {}) }
    },
    {
      id: 3, scope: 1, section: 'Business registration', role: 'button', label: 'Submit registration',
      position: 'visible', distance: 0,
      state: { disabled: overrides.submitDisabled ?? true }
    }
  ]
});

test('System 1A form_blocker + form_sequence guides full 3-step form with 0 LLM calls', () => {
  // Step 1: Disabled submit + proactive/form goal -> first required field
  const s1 = system1ACue('Complete the sample business registration form.', practiceFormContext(), {});
  assert.equal(s1?.strategy, 'form_blocker');
  assert.equal(s1.cue.target.id, 1);
  assert.match(s1.cue.fieldHelp, /full name/i);

  // Step 2: Field 1 filled -> advances immediately to Field 2
  const ctx2 = practiceFormContext({ nameState: { filled: true, invalid: false } });
  const s2 = system1ACue('Complete the sample business registration form.', ctx2, { editedFields: new Set([1]) });
  assert.equal(s2?.strategy, 'form_sequence');
  assert.equal(s2.cue.target.id, 2);

  // Step 3: Both fields valid, submit enabled -> highlights Submit registration
  const ctx3 = practiceFormContext({
    nameState: { filled: true, invalid: false },
    emailState: { filled: true, invalid: false },
    submitDisabled: false
  });
  const s3 = system1ACue('Complete the sample business registration form.', ctx3, { editedFields: new Set([1, 2]) });
  assert.equal(s3?.strategy, 'form_sequence');
  assert.equal(s3.cue.target.id, 3);
});

test('System 1A lexical_match grounds high-margin aria-label & link targets (IKEA, IRCC)', () => {
  const ikea = {
    items: [
      { id: 10, role: 'button', label: 'Track order', section: 'Header', position: 'visible', state: {} },
      { id: 11, role: 'link', label: 'Shopping bag', section: 'Header', position: 'visible', state: {} },
      { id: 12, role: 'link', label: 'Customer service', section: 'Header', position: 'visible', state: {} }
    ]
  };
  const hit = system1ACue('Track my order', ikea);
  assert.equal(hit?.strategy, 'lexical_match');
  assert.equal(hit.cue.target.id, 10);
  assert.ok(hit.margin >= 0.18);

  const ircc = {
    items: [
      { id: 20, role: 'link', label: 'Processing times', section: 'Most requested', position: 'visible', state: {} },
      { id: 21, role: 'link', label: 'Visit Canada', section: 'Services', position: 'visible', state: {} },
      { id: 22, role: 'link', label: 'Work permit', section: 'Services', position: 'visible', state: {} }
    ]
  };
  const irccHit = system1ACue('Check my visa processing time', ircc);
  assert.equal(irccHit?.strategy, 'lexical_match');
  assert.equal(irccHit.cue.target.id, 20);
});

test('Trap 1 guardrail: System 1A abstains cleanly on ambiguous, exploratory, multi-hop, or bypassed goals', () => {
  // 1. Exploratory / comparative query
  const ikeaProducts = {
    items: [
      { id: 1, role: 'link', label: 'LAGKAPTEN Desk', position: 'visible', state: {} },
      { id: 2, role: 'link', label: 'MICKE Desk', position: 'visible', state: {} },
      { id: 3, role: 'link', label: 'Desks & computer desks', position: 'visible', state: {} }
    ]
  };
  assert.equal(system1ACue('Find a cheap wooden desk under $200', ikeaProducts), null);

  // 2. Ambiguous close competitors (margin < 0.18)
  const ambiguous = {
    items: [
      { id: 1, role: 'link', label: 'Apply for visitor visa', position: 'visible', state: {} },
      { id: 2, role: 'link', label: 'Apply for student visa', position: 'visible', state: {} }
    ]
  };
  assert.equal(system1ACue('Apply for visa', ambiguous), null);

  // 3. Multi-hop YouTube transcript behind "...more"
  const youtube = {
    items: [
      { id: 1, role: 'button', label: '...more', position: 'visible', state: { expanded: 'false' } },
      { id: 2, role: 'button', label: 'Share', position: 'visible', state: {} },
      { id: 3, role: 'button', label: 'Save', position: 'visible', state: {} }
    ]
  };
  assert.equal(system1ACue('Open the transcript', youtube), null);

  // 4. Bypass after friction or wrong-target forces escalation to System 2
  assert.equal(system1ACue('Complete the sample business registration form.', practiceFormContext(), { bypassSystem1: true }), null);

  // 5. Multi-clause goal abstains to System 2
  const ircc = {
    items: [
      { id: 20, role: 'link', label: 'Check eligibility', position: 'visible', state: {} },
      { id: 21, role: 'link', label: 'Apply for visitor visa', position: 'visible', state: {} }
    ]
  };
  assert.equal(system1ACue('Check eligibility and apply for a visitor visa', ircc), null);
});

test('System 1B extracts micro-plan from System 2 JSON and advances locally across steps', () => {
  const ctx1 = practiceFormContext();
  const raw = JSON.stringify({
    action: 'click', target_element_id: 1, scroll_direction: 'none', instruction: 'Use Legal business name',
    reason: 'First required field', field_help: 'Enter your company name.', expected_outcome: 'none', outcome_label: '',
    next_steps: [
      { action: 'click', target_element_id: 2, field_help: 'Enter your email address.' },
      { action: 'click', target_element_id: 3, expected_outcome: 'appears', outcome_label: 'Registration complete' }
    ]
  });
  const parsed = interpretCue(raw, ctx1.items);
  assert.equal(parsed.nextSteps?.length, 2);
  const plan = createMicroPlan(parsed.nextSteps, ctx1);

  // Step 2 advances locally
  const ctx2 = practiceFormContext({ nameState: { filled: true, invalid: false } });
  const adv2 = advanceMicroPlan(plan, ctx2, { editedFields: new Set([1]), trigger: 'result' });
  assert.equal(adv2.valid, true);
  assert.equal(adv2.cue.target.id, 2);
  assert.equal(adv2.remainingPlan.steps.length, 1);

  // Step 3 advances locally once submit is enabled
  const ctx3 = practiceFormContext({
    nameState: { filled: true, invalid: false },
    emailState: { filled: true, invalid: false },
    submitDisabled: false
  });
  const adv3 = advanceMicroPlan(adv2.remainingPlan, ctx3, { editedFields: new Set([1, 2]), trigger: 'result' });
  assert.equal(adv3.valid, true);
  assert.equal(adv3.cue.target.id, 3);
  assert.equal(adv3.remainingPlan, null);
});

test('Trap 2 guardrail: System 1B immediately invalidates micro-plan on modal, alert, friction, wrong-target, or disabled target', () => {
  const ctx1 = practiceFormContext();
  const steps = extractMicroPlan([
    { action: 'click', target_element_id: 2 },
    { action: 'click', target_element_id: 3 }
  ], ctx1.items, 1);
  const plan = createMicroPlan(steps, ctx1);

  // Unexpected modal/dialog popped up
  const withDialog = { ...practiceFormContext(), dialogCount: 1 };
  assert.deepEqual(advanceMicroPlan(plan, withDialog, { trigger: 'result' }), { valid: false, reason: 'unexpected_dialog' });

  // Unexpected alert banner appeared
  const withAlert = { ...practiceFormContext(), statuses: [{ scope: 1, kind: 'alert', category: 'validation' }] };
  assert.deepEqual(advanceMicroPlan(plan, withAlert, { trigger: 'result' }), { valid: false, reason: 'unexpected_alert' });

  // User friction or wrong-target invalidates immediately
  assert.deepEqual(advanceMicroPlan(plan, ctx1, { trigger: 'friction' }), { valid: false, reason: 'invalidated_by_friction' });
  assert.deepEqual(advanceMicroPlan(plan, ctx1, { trigger: 'wrong-target' }), { valid: false, reason: 'invalidated_by_wrong-target' });

  // Document navigated
  const navigated = { ...ctx1, documentId: 'doc-2' };
  assert.deepEqual(advanceMicroPlan(plan, navigated, { trigger: 'result' }), { valid: false, reason: 'document_changed' });

  // Target still disabled (user skipped Field 2 and tried to jump to disabled Submit)
  const submitOnlyPlan = createMicroPlan([{ targetId: 3, targetKey: JSON.stringify(['button', 'Submit registration', 'Business registration', null]), label: 'Submit registration', role: 'button', action: 'click', fieldHelp: '', expected: { kind: 'none', label: '' } }], ctx1);
  assert.deepEqual(advanceMicroPlan(submitOnlyPlan, ctx1, { trigger: 'result' }), { valid: false, reason: 'target_disabled' });
});

test('System 1A form_complete detects verified submission completion cleanly with 0 LLM calls', () => {
  const doneCtx = {
    documentId: 'doc-form',
    url: 'https://firelens-practice.vercel.app/',
    dialogCount: 0,
    statuses: [],
    landmarks: ['Business registration', 'Registration complete'],
    items: [{ id: 9, scope: 2, section: 'Registration complete', role: 'button', label: 'Try again', position: 'visible', state: {} }]
  };
  const done = system1ACue('Complete the sample business registration form.', doneCtx, {
    editedFields: new Set([1, 2]),
    submittedForm: true
  });
  assert.equal(done?.strategy, 'form_complete');
  assert.equal(done.cue.action, 'done');
  assert.equal(done.cue.expected.label, 'Registration complete');
});
