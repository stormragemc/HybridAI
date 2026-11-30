import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseFrictionRoute, createFrictionGate } from '../root/friction-routing.js';

test('a sustained friction spike fires once and pauses during loading', () => {
  const gate = createFrictionGate();
  const stuck = { score: 0.8 };
  assert.equal(gate(stuck, 0), false);
  assert.equal(gate(stuck, 249), false);
  assert.equal(gate({ ...stuck, decisionPaused: true }, 500), false);
  assert.equal(gate(stuck, 750), false);
  assert.equal(gate(stuck, 1250), true);
  assert.equal(gate(stuck, 1500), false);
  assert.equal(gate({ score: 0.1 }, 1750), false);
  assert.equal(gate(stuck, 2000), false);
  assert.equal(gate(stuck, 2500), true);
});

test('routing honors sensitive-page policy and per-task screenshot opt-in', () => {
  assert.equal(chooseFrictionRoute({ mode: 'adaptive' }), 'cloud');
  assert.equal(chooseFrictionRoute({ mode: 'adaptive', allowVisual: true }), 'visual');
  assert.equal(chooseFrictionRoute({ mode: 'adaptive', sensitive: true, allowVisual: true }), 'local');
  assert.equal(chooseFrictionRoute({ mode: 'local' }), 'local');
});
