import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkModel, CLASSES, predict } from '../src/model.js';
import { EXTENDED_FEATURE_NAMES, extendFeatures } from '../src/model-features.js';
import { createFrictionEstimator } from '../src/reader.js';
import { summarizeInteractions } from '../src/interaction.js';
import { extractFeatures, fastSignals, FEATURE_NAMES } from '../src/signals.js';
import { pairedScenario, PATTERNS } from '../training/interaction-scenarios.js';

const model = checkModel(JSON.parse(readFileSync(new URL('../model/interaction-friction-v2.json', import.meta.url))));
const oldModel = checkModel(JSON.parse(readFileSync(new URL('../model/interaction-friction.json', import.meta.url))));
const helpMass = (p) => p.blocked + p.lost + p.confused + p.frustrated;

test('v2 validates both formats and uses learned splits from all six new signal groups', () => {
  assert.equal(oldModel.features.length, 43);
  assert.deepEqual(model.features, EXTENDED_FEATURE_NAMES);
  assert.throws(() => checkModel({ ...model, features: [...model.features].reverse() }));
  const used = new Set(model.trees.flatMap(([, nodes]) => nodes
    .filter((node) => Array.isArray(node) && node[0] >= FEATURE_NAMES.length)
    .map(([feature]) => model.features[feature].split('.')[0])));
  assert.deepEqual([...used].sort(), ['edits', 'keyIntent', 'keyboard', 'navigation', 'pointer', 'response']);
});

for (const [family, quiet, friction] of PATTERNS) {
  test('v2 distinguishes an ordinary and needs-help example in ' + family, () => {
    for (const [outcome, expected] of [[false, quiet], [true, friction]]) {
      const { events, now, baseline } = pairedScenario(family, outcome, 1137, 2, 'alternate');
      const fast = fastSignals(events, now, baseline);
      const original = extractFeatures(events, now, baseline, fast);
      const extended = extendFeatures(original, summarizeInteractions(events, now), fast.pageResponse);
      const estimated = predict(model, extended);
      const highest = CLASSES.reduce((a, b) => estimated[a] > estimated[b] ? a : b);
      assert.equal(highest, expected);
      assert.equal(helpMass(estimated) >= 0.65, outcome);
    }
  });
}

test('the reader evaluates new features and keeps the original feature vector available for the recorder', () => {
  const { events, now, baseline } = pairedScenario('keyboard', true, 1137, 2, 'alternate');
  const reader = createFrictionEstimator({ model, initialBaseline: baseline });
  for (const event of events) reader.record(event);
  const result = reader.sample(now);
  assert.equal(result.features.length, 43);
  assert.ok(result.interaction.keyboard.dialogTabReturns > 0);
  assert.ok(result.probabilities.confused > 0.65);
});
