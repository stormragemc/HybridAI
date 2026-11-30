import { EXTENDED_FEATURE_NAMES } from './model-features.js';
import { FEATURE_NAMES } from './signals.js';
import { checkRefinement, refineProbabilities } from './refinement.js';

export const CLASSES = Object.freeze(['none', 'blocked', 'lost', 'confused', 'waiting', 'frustrated']);
export const MODEL_FORMAT = 'interaction-friction-gbdt-v1';

export const EXTENDED_MODEL_FORMAT = 'interaction-friction-gbdt-v2';

export function checkModel(model) {
  const expected = model?.format === EXTENDED_MODEL_FORMAT ? EXTENDED_FEATURE_NAMES
    : model?.format === MODEL_FORMAT ? FEATURE_NAMES : null;
  if (!expected || !Array.isArray(model.classes)
    || model.classes.join() !== CLASSES.join() || !Array.isArray(model.features)
    || model.features.length !== expected.length || model.features.some((name, index) => name !== expected[index])
    || !Array.isArray(model.trees) || !model.trees.length) {
    throw new TypeError('The model format, classes, or feature order do not match this reader.');
  }
  for (const [classIndex, nodes] of model.trees) {
    if (!Number.isInteger(classIndex) || classIndex < 0 || classIndex >= CLASSES.length
      || !Array.isArray(nodes) || !nodes.length) throw new TypeError('Invalid tree.');
    for (const [index, node] of nodes.entries()) {
      if (typeof node === 'number' && Number.isFinite(node)) continue;
      if (!Array.isArray(node) || node.length !== 4) throw new TypeError('Invalid tree node.');
      const [feature, threshold, left, right] = node;
      if (!Number.isInteger(feature) || feature < 0 || feature >= expected.length
        || !Number.isFinite(threshold) || ![left, right].every((child) =>
          Number.isInteger(child) && index < child && child < nodes.length)) throw new TypeError('Invalid tree split.');
    }
  }
  if (model.refinement !== undefined) {
    if (model.format !== EXTENDED_MODEL_FORMAT) throw new TypeError('V3 requires the extended model.');
    checkRefinement(model.refinement);
  }
  return model;
}

export function predict(model, features) {
  const logits = Array(CLASSES.length).fill(0);
  for (const [classIndex, nodes] of model.trees) {
    let node = nodes[0];
    while (Array.isArray(node)) {
      const [feature, threshold, left, right] = node;
      node = nodes[Math.fround(features[feature]) <= threshold ? left : right];
    }
    logits[classIndex] += node;
  }
  const max = Math.max(...logits);
  const terms = logits.map((logit) => Math.exp(logit - max));
  const total = terms.reduce((sum, term) => sum + term, 0);
  const probabilities = Object.fromEntries(CLASSES.map((label, index) => [label, terms[index] / total]));
  return model.refinement ? refineProbabilities(probabilities, features, model.refinement) : probabilities;
}
