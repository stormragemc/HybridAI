import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyInput, summarizeDocumentVisits, summarizeInteractions, waitingAfterCorrection } from '../src/interaction.js';
import { createFrictionEstimator } from '../src/reader.js';
import { FEATURE_NAMES } from '../src/signals.js';
import { sanitizeSamples } from '../recorder/metrics.js';

test('input categories use browser signals and leave unclassified changes unclaimed', () => {
  assert.equal(classifyInput('insertFromPaste', false), 'pastes');
  assert.equal(classifyInput('insertText', true), 'composing');
  assert.equal(classifyInput('historyUndo', false), 'undo');
  assert.equal(classifyInput('historyRedo', false), 'redo');
  assert.equal(classifyInput('insertReplacementText', false), 'replacements');
  assert.equal(classifyInput('', false), 'unclassified');
});

test('focus revisits and tab returns are counted while direction changes clear a partial dialog cycle', () => {
  const focus = (id, t, navigation = 'tabForward') => ({ type: 'focus', id, t, navigation, dialogId: 6 });
  const events = [focus(1, 100), focus(2, 200), focus(1, 300), focus(2, 400, 'tabBackward')];
  const { keyboard } = summarizeInteractions(events, 500);
  assert.equal(keyboard.focusRevisits, 2);
  assert.equal(keyboard.dialogTabReturns, 1);
});

test('an edit after validation is counted once for that field and stays in an independent counter', () => {
  const events = [
    { type: 'invalid', id: 1, t: 100 },
    { type: 'input-edit', kind: 'pastes', id: 2, t: 200 },
    { type: 'input-edit', kind: 'pastes', id: 1, t: 300 },
    { type: 'input-edit', kind: 'undo', id: 1, t: 400 }
  ];
  const { edits } = summarizeInteractions(events, 600);
  assert.equal(edits.pastes, 2);
  assert.equal(edits.undo, 1);
  assert.equal(edits.afterValidation, 1);
});

test('a different form submission cannot resolve a correction in the original form', () => {
  const invalid = (t) => ({ type: 'invalid', id: 1, formId: 9, t });
  const edit = (t) => ({ type: 'input-edit', kind: 'pastes', id: 1, t });
  const submit = (formId, t) => ({ type: 'form-submit', formId, t });
  const events = [invalid(100), edit(200), submit(8, 300), invalid(400), edit(500), submit(9, 600)];
  const { edits } = summarizeInteractions(events, 750);
  assert.equal(edits.rejectedAfterCorrection, 1);
  assert.equal(edits.submittedAfterCorrection, 1);
  assert.equal(waitingAfterCorrection(events.slice(0, 3), 350), false);
  assert.equal(waitingAfterCorrection(events, 750), true);
  assert.equal(waitingAfterCorrection([...events, invalid(800)], 850), false);
  assert.equal(waitingAfterCorrection(events, 2200), false);
});

test('route and section loops only count returns to the same anonymous destination within each kind', () => {
  const nav = (kind, id, t, initial = false) => ({ type: 'navigation', kind, id, t, initial });
  const events = [
    nav('route', 1, 100, true), nav('section', 1, 140), nav('route', 2, 300),
    nav('section', 2, 350), nav('section', 2, 355), nav('route', 1, 380), nav('section', 1, 400)
  ];
  assert.deepEqual(summarizeInteractions(events, 450).navigation,
    { routeChanges: 2, sectionChanges: 3, revisits: 2, backtracks: 2 });
  assert.deepEqual(summarizeDocumentVisits([1, 2, 2, 1].map((routeId) => ({ routeId, type: 'document' }))),
    { routeChanges: 2, sectionChanges: 0, revisits: 1, backtracks: 1 });
});

test('pointer counters distinguish input types, swipes with movement, and swipes with no observed movement', () => {
  const drag = (t, pointerType, extra = {}) => ({ type: 'drag', t, startedAt: t - 100, dx: -45, dy: 9,
    pointerType, scrollId: 1, scrollDx: 0, ...extra });
  const events = [
    { type: 'press', pointerType: 'mouse', t: 100 },
    { type: 'press', pointerType: 'touch', t: 200 },
    { type: 'press', pointerType: 'pen', t: 300 },
    drag(600, 'touch', { cancelled: true }),
    { type: 'scroll', id: 1, x: 40, dx: 40, t: 650 },
    drag(1100, 'mouse'),
    { type: 'scroll', id: 2, x: 70, dx: 70, t: 1200 },
    drag(1600, 'pen', { scrollDx: 22 }),
    drag(1900, 'touch', { cancelled: true })
  ];
  const { pointer } = summarizeInteractions(events, 2300);
  assert.deepEqual(pointer, { mousePresses: 1, touchPresses: 1, penPresses: 1, drags: 4,
    mouseDrags: 1, touchDrags: 2, penDrags: 1, horizontalDrags: 4, horizontalDragsWithScroll: 2,
    horizontalDragsWithoutScroll: 1, horizontalScrolls: 2 });
});

test('new signals remain separate from the model inputs and exports allow only listed counters', () => {
  const detector = createFrictionEstimator();
  detector.record({ type: 'move', x: 0, y: 0, t: 10 });
  detector.record({ type: 'key-action', kind: 'tabForward', t: 50 });
  const reading = detector.sample(200);
  assert.equal(reading.features.length, FEATURE_NAMES.length);
  assert.equal(reading.features.length, 43);
  const [exported] = sanitizeSamples([{
    ...reading, t: 200, step: 1, active: true,
    interaction: { ...reading.interaction, edits: { privateFieldValue: 'secret', pastes: 2 } }
  }], 1, 43, 1000);
  assert.equal(exported.interaction.keyboard.tabForward, 1);
  assert.equal(exported.interaction.edits.pastes, 2);
  assert.doesNotMatch(JSON.stringify(exported), /privateFieldValue|secret/);
});
