import assert from 'node:assert/strict';
import test from 'node:test';
import { loadModels } from '../benchmark/model.js';
import { toSample } from '../recorder/metrics.js';
import { emptyInteraction } from '../src/interaction.js';
import { extendFeatures } from '../src/model-features.js';
import { predict } from '../src/model.js';
import { createFrictionEstimator } from '../src/reader.js';
import { FEATURE_NAMES } from '../src/signals.js';

const { v2, v3 } = loadModels();
const help = (p) => p.blocked + p.lost + p.confused + p.frustrated;

test('refinement increases help for unproductive widget cycling and honors ordinary activation and verified progress', () => {
  const signals = Object.fromEntries(FEATURE_NAMES.map((key) => [key, 0]));
  signals.secondsSinceProgress = 30;
  const interaction = emptyInteraction();
  interaction.keyboard.widgetArrows = 10;
  interaction.keyboard.focusRevisits = 5;
  function compare(context) {
    const features = extendFeatures(
      FEATURE_NAMES.map((key) => signals[key]),
      interaction,
      context
    );
    return [predict(v2, features), predict(v3, features)];
  }
  const [baseline, refined] = compare();
  assert.ok(help(refined) > 0.65 && help(refined) > help(baseline));
  assert.ok(Math.abs(1 - Object.values(refined).reduce((sum, p) => sum + p, 0)) < 1e-12);
  let [before, after] = compare({ state: 'loading' });
  assert.deepEqual(after, before);

  signals.secondsSinceProgress = 0.25;
  [before, after] = compare();
  assert.deepEqual(after, before);
  signals.secondsSinceProgress = 30;
  interaction.keyIntent.enterActivate = 3;
  [before, after] = compare();
  assert.deepEqual(after, before);
});

test('v3 can read repeated document backtracks on arrival, then expires the extra activity window', () => {
  const legacy = createFrictionEstimator({ model: v2 });
  const candidate = createFrictionEstimator({ model: v3 });
  for (let index = 0; index <= 5; index++) {
    const visit = {
      type: 'navigation',
      kind: 'document',
      initial: index === 0,
      id: 1 + (index % 2),
      t: index * 650
    };
    legacy.record(visit);
    candidate.record(visit);
  }
  assert.equal(legacy.sample(3500).features, null);
  const reading = candidate.sample(3500);
  assert.equal(reading.navigationOnly, true);
  assert.ok(help(reading.probabilities) >= 0.65);
  assert.equal(toSample(reading, 3500, 6).navigationOnly, true);
  assert.equal(candidate.sample(5350).features, null);
});
