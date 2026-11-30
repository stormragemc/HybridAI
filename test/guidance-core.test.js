import assert from 'node:assert/strict';
import test from 'node:test';
import { clarificationFor } from '../root/guidance-core.js';

const context = { items: [
  { role: 'tab', label: 'Maria', position: 'visible' },
  { role: 'tab', label: 'Carl Andersen', position: 'below' },
  { role: 'tab', label: 'Archived', position: 'visible', state: { disabled: true } }
] };

test('an unnamed choice among available tabs prompts for clarification', () => {
  const cue = clarificationFor('Open the tab I need.', context);
  assert.equal(cue?.action, 'clarify');
  assert.match(cue.instruction, /Maria, Carl Andersen/);
  assert.doesNotMatch(cue.instruction, /Archived/);
});

test('specific goals and goals with a supplied answer proceed without a local prompt', () => {
  assert.equal(clarificationFor('Open the Carl Andersen tab.', context), null);
  assert.equal(clarificationFor('Open the tab I need.\nUser clarification: The Carl Andersen tab.', context), null);
});
