import { readFileSync } from 'node:fs';
import { checkModel, predict } from '../src/model.js';
import { extendFeatures } from '../src/model-features.js';

export const MODEL_FILES = Object.freeze({
  v1: 'interaction-friction.json',
  v2: 'interaction-friction-v2.json',
  v3: 'interaction-friction-v3.json'
});

export function loadModels() {
  const artifact = (version) =>
    JSON.parse(readFileSync(new URL('../model/' + MODEL_FILES[version], import.meta.url)));
  const v1 = checkModel(artifact('v1'));
  const v2 = checkModel(artifact('v2'));
  const v3 = checkModel({ ...v2, refinement: artifact('v3') });
  return { v1, v2, v3 };
}

export function replayProbabilities(models, version, sample) {
  if (!Array.isArray(sample.features)) return null;
  return predict(
    models[version],
    version === 'v1'
      ? sample.features
      : extendFeatures(sample.features, sample.interaction, sample.pageResponse)
  );
}

export const helpProbability = (probs) =>
  probs ? probs.blocked + probs.lost + probs.confused + probs.frustrated : 0;

export function percentile(sortedNumbers, fraction) {
  return sortedNumbers.length
    ? sortedNumbers[Math.max(0, Math.ceil(fraction * sortedNumbers.length) - 1)]
    : null;
}
