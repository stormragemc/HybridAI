import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkModel, CLASSES, predict } from '../src/model.js';
import { createFrictionEstimator } from '../src/reader.js';
import { extractFeatures, fastSignals, FEATURE_NAMES } from '../src/signals.js';
import { profile, scenario } from '../training/scenarios.js';

const model = JSON.parse(readFileSync(new URL('../model/interaction-friction.json', import.meta.url), 'utf8'));
const press = (t, id = 1, extra = {}) => ({
  type: 'press', t, id, x: 100, y: 100, interactive: true,
  disabled: false, near: 0, ...extra
});

test('two attempts on one disabled control qualify for help', () => {
  assert.equal(fastSignals([press(100, 1, { disabled: true })], 225).score, 0.6);
  const events = [press(100, 1, { disabled: true }), press(300, 1, { disabled: true })];
  assert.equal(fastSignals(events, 350).score, 0.9);
  assert.equal(fastSignals(events, 350).kind, 'disabled');
  assert.equal(fastSignals(events, 1850).score, 0);
});

test('a committed change clears recent attempts on a disabled control', () => {
  const events = [press(100, 1, { disabled: true }), press(300, 1, { disabled: true }),
    { type: 'progress', t: 320 }];
  assert.equal(fastSignals(events, 350).kind, null);
});

test('repeated unproductive presses differ from clicking multiple controls or selecting text', () => {
  assert.equal(fastSignals([press(100), press(240), press(420)], 475).kind, 'rage');
  assert.equal(fastSignals([press(100), press(240, 2), press(420, 3)], 475).kind, null);
  const updates = [press(100), { type: 'response', t: 145 }, press(240), { type: 'response', t: 290 }, press(420)];
  assert.equal(fastSignals(updates, 475).kind, null);
  const selection = [100, 240, 420].map((t) => press(t, 1, { selectedText: true, interactive: false }));
  assert.equal(fastSignals(selection, 475).kind, null);
});

test('circling triggers a geometry rule and straight movement does not', () => {
  const points = Array.from({ length: 47 }, (_, i) => ({
    type: 'move', t: i * 28, x: 160 + 38 * Math.cos(i * 0.25), y: 170 + 38 * Math.sin(i * 0.25)
  }));
  assert.equal(fastSignals(points, 1300).kind, 'orbit');
  const straight = points.map((point, i) => ({ ...point, x: i * 6, y: 170 }));
  assert.equal(fastSignals(straight, 1300).kind, null);
});

test('the reader stays quiet during reading and resets when the tab is hidden or the step changes', () => {
  const detector = createFrictionEstimator();
  const feed = () => {
    detector.record(press(100, 1, { disabled: true }));
    detector.record(press(350, 1, { disabled: true }));
  };
  assert.equal(detector.sample(100).mood, null);
  feed();
  const first = detector.sample(400);
  assert.ok(first.reaction > 0 && first.reaction < 1);
  assert.equal(first.mood, 'frustrated');
  assert.ok(detector.sample(660).reaction > first.reaction);
  detector.record({ type: 'step', t: 680 });
  assert.equal(detector.sample(700).reaction, 0);
  detector.record({ type: 'visibility', visible: false, t: 720 });
  assert.equal(detector.sample(800).mood, 'away');
  assert.equal(detector.sample(800).reaction, 0);
  detector.record({ type: 'visibility', visible: true, t: 840 });
  assert.equal(detector.sample(900).mood, null);
});

test('moving out of the page suppresses reaction', () => {
  const detector = createFrictionEstimator();
  detector.record(press(100, 1, { disabled: true }));
  detector.record({ type: 'pointerPresence', inside: false, t: 200 });
  assert.equal(detector.sample(1200).mood, 'away');
  assert.equal(detector.sample(1200).reaction, 0);
});

test('model matches the feature schema and the six sample scenarios', () => {
  assert.equal(checkModel(model).trees.length, 360);
  assert.equal(FEATURE_NAMES.length, 43);
  assert.throws(() => checkModel({ ...model, features: [...model.features].reverse() }));
  const person = profile(782379);
  for (const label of CLASSES) {
    const { events, now } = scenario(label, person, 73514);
    const features = extractFeatures(events, now, person.baseline);
    assert.equal(features.length, 43);
    assert.ok(features.every(Number.isFinite));
    const probabilities = predict(model, features);
    assert.ok(Math.abs(Object.values(probabilities).reduce((a, b) => a + b) - 1) < 1e-12);
    const best = CLASSES.reduce((winner, candidate) => probabilities[candidate] > probabilities[winner] ? candidate : winner);
    assert.equal(best, label);
  }
});

test('visible waiting keeps the actionable reaction muted', () => {
  const person = profile(782379);
  const { events, now } = scenario('waiting', person, 73514);
  const detector = createFrictionEstimator({ model, initialBaseline: person.baseline });
  for (const event of events) detector.record(event);
  const reading = detector.sample(now);
  assert.ok(reading.probabilities.waiting > 0.7);
  assert.equal(reading.reaction, 0);
});

const scopedResponse = (t, ...responses) => ({ type: 'response', t, responses });

test('an unrelated widget updating cannot erase a same-control retry', () => {
  const events = [
    press(100), scopedResponse(200, { kind: 'ui-change', id: 30 }),
    press(240), scopedResponse(300, { kind: 'loading-start', id: 30 }),
    press(450), scopedResponse(510, { kind: 'ui-change', id: 30 })
  ];
  const reading = fastSignals(events, 550);
  assert.equal(reading.scores.rage, 0.55);
  assert.equal(reading.pageResponse.state, 'no-response');
  assert.equal(reading.pageResponse.unrelatedChanges, 1);
});

test('a related, explicitly controlled region can acknowledge a click', () => {
  const events = [100, 250, 400].map((t) => press(t, 1, { controlledIds: [20] }));
  const reading = fastSignals([...events,
    scopedResponse(450, { kind: 'ui-change', id: 21, ancestors: [20] })
  ], 510);
  assert.equal(reading.scores.rage, 0);
  assert.equal(reading.pageResponse.state, 'changed');
  assert.equal(reading.pageResponse.relatedChanges, 1);
});

test('related loading pauses the reaction across retries and an unrelated finish', () => {
  const detector = createFrictionEstimator();
  for (const t of [100, 200, 300]) detector.record(press(t, 1, { controlledIds: [20] }));
  assert.ok(detector.sample(340).reaction > 0);
  detector.record(scopedResponse(365, { kind: 'loading-start', id: 20 }));
  detector.record(press(430, 1, { controlledIds: [20] }));
  detector.record(scopedResponse(480, { kind: 'loading-end', id: 30 }));
  const waiting = detector.sample(520);
  assert.equal(waiting.pageResponse.state, 'loading');
  assert.equal(waiting.fastScores.rage, 0);
  assert.equal(waiting.reaction, 0);
  detector.record(scopedResponse(900, { kind: 'loading-end', id: 20 }));
  assert.equal(detector.sample(1000).pageResponse.state, 'loading-ended');
});

test('the same-form validation reports the blocker without erasing the retries', () => {
  const attempts = [100, 250, 400].map((t) => press(t, 1, { formId: 20, submit: true }));
  const reading = fastSignals([...attempts, { type: 'invalid', kind: 'validation', t: 440, id: 3, formId: 20 }], 500);
  assert.equal(reading.pageResponse.state, 'validation');
  assert.equal(reading.pageResponse.validation, 1);
  assert.equal(reading.scores.rage, 0.55);
});

test('an old loading start does not suppress new repeated clicks indefinitely', () => {
  const events = [scopedResponse(100, { kind: 'loading-start', id: 20 }),
    ...[8200, 8400, 8600].map((t) => press(t, 1, { controlledIds: [20] }))];
  const reading = fastSignals(events, 8700);
  assert.equal(reading.scores.rage, 0.55);
  assert.equal(reading.pageResponse.state, 'no-response');
});
