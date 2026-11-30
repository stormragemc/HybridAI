import { summarizeInteractions } from '../src/interaction.js';
import { CLASSES } from '../src/model.js';
import { extendFeatures, EXTENDED_FEATURE_NAMES } from '../src/model-features.js';
import { extractFeatures, fastSignals } from '../src/signals.js';
import { legacyScenario, pairedScenario, PATTERNS } from './interaction-scenarios.js';

const rows = [];
const groups = [
  { split: 'train', count: 60, start: 20, cases: 8, layout: 'standard' },
  { split: 'test', count: 20, start: 920, cases: 6, layout: 'alternate' }
];

function add(data, split, personId, label, family) {
  const { events, now, baseline } = data;
  const fast = fastSignals(events, now, baseline);
  const legacy = extractFeatures(events, now, baseline, fast);
  const x = extendFeatures(legacy, summarizeInteractions(events, now), fast.pageResponse);
  rows.push({ split, personId, family, label: CLASSES.indexOf(label), x });
}

for (const { split, count, start, cases, layout } of groups) {
  for (let personId = start; personId < start + count; personId++) {
    for (let run = 0; run < cases; run++) {
      add(pairedScenario('ordinary', false, personId, run, layout), split, personId, 'none', 'ordinary');
      for (const [family, quiet, friction] of PATTERNS) {
        add(pairedScenario(family, false, personId, run, layout), split, personId, quiet, family);
        add(pairedScenario(family, true, personId, run, layout), split, personId, friction, family);
      }
    }
    for (const [index, label] of CLASSES.entries()) {
      for (let run = 0; run < 3; run++) {
        add(legacyScenario(label, personId, personId * 3517 + index * 313 + run * 37), split, personId, label, 'legacy');
      }
    }
  }
}
console.log(JSON.stringify({ features: EXTENDED_FEATURE_NAMES, classes: CLASSES, rows }));
