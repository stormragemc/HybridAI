import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPrompt, clarificationFor, compactContext, interpretCue } from '../root/guidance-core.js';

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

test('compaction preserves ranked targets and distinct groups within a strict budget', () => {
  const control = (id, scope, section, label) => ({ id, scope, section, label, role: 'button', position: 'visible' });
  const input = {
    items: [
      control(1, 7, 'Application details', 'Continue'),
      control(2, 9, 'Supporting documents', 'Continue'),
      { ...control(3, 7, 'Application details', 'Eligibility'), position: 'below', state: { expanded: 'false' } },
      control(4, 7, 'Application details', 'A lower-priority control with an extremely long name'.repeat(8))
    ],
    landmarks: ['Application details', 'Supporting documents'],
    statuses: [{ scope: 7, kind: 'busy' }, { scope: 12, kind: 'alert' }]
  };
  const compacted = compactContext(input, 279);
  assert.equal(compacted.text.length <= 279, true);
  assert.deepEqual(compacted.items.map(({ id }) => id), [1, 2, 3]);
  assert.deepEqual(compactContext(input, 279), compacted);
  assert.equal(compacted.text.match(/Application details/g).length, 1);
  assert.match(compacted.text, /\[3\] button "Eligibility" \(below, expanded=false\)/);
  assert.doesNotMatch(compacted.text, /group 12|lower-priority/);
  assert.equal(interpretCue('{"action":"click","target_element_id":2}', compacted.items).target.scope, 9);
  assert.throws(() => interpretCue('{"action":"click","target_element_id":4}', compacted.items));
  assert.match(buildPrompt({ goal: 'Continue the application', context: compacted, progress: 'Eligibility opened.' }),
    /^User goal: Continue the application\nLast verified progress: Eligibility opened\./);
});
