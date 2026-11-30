import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CLASSES, predict } from '../src/model.js';
import { FEATURE_NAMES } from '../src/signals.js';
import { POLICY } from '../recorder/metrics.js';
import { helpProbability, loadModels, MODEL_FILES } from './model.js';

function averagePrecision(points) {
  const sorted = [...points].sort((a, b) => b.score - a.score);
  const positives = points.filter((point) => point.needsHelp).length;
  if (!positives) return null;
  let found = 0;
  let area = 0;
  for (let start = 0; start < sorted.length; ) {
    let end = start;
    let positivesAtScore = 0;
    while (end < sorted.length && sorted[end].score === sorted[start].score) {
      positivesAtScore += Number(sorted[end].needsHelp);
      end++;
    }
    found += positivesAtScore;
    area += (positivesAtScore / positives) * (found / end);
    start = end;
  }
  return Math.min(1, area);
}

function classification(model, rows, version) {
  const matrix = CLASSES.map(() => CLASSES.map(() => 0));
  const points = [];
  for (const { x, label } of rows) {
    const probabilities = predict(model, version === 'v1' ? x.slice(0, FEATURE_NAMES.length) : x);
    const guess = CLASSES.reduce((best, name) =>
      probabilities[name] > probabilities[best] ? name : best
    );
    matrix[label][CLASSES.indexOf(guess)]++;
    points.push({
      score: helpProbability(probabilities),
      needsHelp: !['none', 'waiting'].includes(CLASSES[label])
    });
  }
  const curve = Array.from({ length: 21 }, (_, index) => index / 20).map((threshold) => {
    const trueOffers = points.filter((p) => p.needsHelp && p.score >= threshold).length;
    const unwantedOffers = points.filter((p) => !p.needsHelp && p.score >= threshold).length;
    return {
      threshold,
      trueOffers,
      unwantedOffers,
      recall: trueOffers / points.filter((p) => p.needsHelp).length,
      precision: trueOffers + unwantedOffers > 0 ? trueOffers / (trueOffers + unwantedOffers) : null
    };
  });
  return {
    exact: matrix.reduce((count, row, i) => count + row[i], 0),
    averagePrecision: averagePrecision(points),
    matrix,
    atFixedThreshold: curve.find((row) => row.threshold === POLICY.modelThreshold),
    precisionRecall: curve
  };
}

const dataset = JSON.parse(
  execFileSync(process.execPath, ['training/extended-dataset.js'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
);
const training = dataset.rows.filter((row) => row.split === 'train');
const testing = dataset.rows.filter((row) => row.split === 'test');
const trainPeople = new Set(training.map((row) => row.personId));
if (testing.some((row) => trainPeople.has(row.personId)))
  throw new Error('Evaluation profile leaked into training.');
const models = loadModels();
const modelSha256 = Object.fromEntries(
  Object.entries(MODEL_FILES).map(([version, file]) => [
    version,
    createHash('sha256')
      .update(readFileSync(new URL('../model/' + file, import.meta.url)))
      .digest('hex')
  ])
);

console.log(
  JSON.stringify(
    {
      evidence: 'synthetic-held-out-profiles',
      modelSha256,
      labels: CLASSES,
      samples: testing.length,
      heldOutProfiles: new Set(testing.map((row) => row.personId)).size,
      versions: Object.fromEntries(
        Object.keys(models).map((version) => [
          version,
          classification(models[version], testing, version)
        ])
      )
    },
    null,
    2
  )
);
