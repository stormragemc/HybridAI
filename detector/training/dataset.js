import { CLASSES } from '../src/model.js';
import { extractFeatures, FEATURE_NAMES } from '../src/signals.js';
import { profile, scenario } from './scenarios.js';

const rows = [];
const groups = [
  { split: 'train', count: 45, seedOffset: 10, casesPerClass: 16 },
  { split: 'test', count: 15, seedOffset: 910, casesPerClass: 12 }
];
for (const { split, count, seedOffset, casesPerClass } of groups) {
  for (let personIndex = 0; personIndex < count; personIndex++) {
    const personId = seedOffset + personIndex;
    const person = profile(personId * 173);
    for (let classIndex = 0; classIndex < CLASSES.length; classIndex++) {
      for (let run = 0; run < casesPerClass; run++) {
        const seed = personId * 74843 + classIndex * 1069 + run * 11;
        const variant = run % 5 === 0 ? 'challenge' : 'standard';
        const { events, now } = scenario(CLASSES[classIndex], person, seed, { variant });
        rows.push({ split, personId, label: classIndex, x: extractFeatures(events, now, person.baseline) });
      }
    }
  }
}
console.log(JSON.stringify({ features: FEATURE_NAMES, classes: CLASSES, rows }));
