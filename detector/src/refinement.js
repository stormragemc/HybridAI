import { EXTENDED_FEATURE_NAMES } from './model-features.js';

export const REFINEMENT_FORMAT = 'interaction-friction-refinement-v3';
export const REFINED_MODEL_ID = 'scripted-calibration-v3';

const groups = Object.freeze({
  navigation: [
    'navigation.backtracks',
    'navigation.revisits',
    'navigation.routeChanges',
    'navigation.sectionChanges',
    'secondsSinceProgress'
  ],
  keyboard: [
    'keyboard.widgetArrows',
    'keyboard.focusRevisits',
    'keyIntent.enterActivate',
    'navigation.sectionChanges',
    'keyIntent.heldKeys',
    'secondsSinceProgress'
  ]
});
const indices = Object.fromEntries(
  Object.entries(groups).map(([name, keys]) => [
    name,
    keys.map((key) => EXTENDED_FEATURE_NAMES.indexOf(key))
  ])
);
const loadingIndex = EXTENDED_FEATURE_NAMES.indexOf('response.state.loading');

export function calibrationInputs(features) {
  const navigation = indices.navigation.map((index) => features[index]);
  const keyboard = indices.keyboard.map((index) => features[index]);
  const changes = navigation[2] + navigation[3];
  return {
    navigation:
      navigation[0] >= 2 && navigation[1] >= 2
        ? [navigation[0], navigation[1] / Math.max(1, changes), Math.min(navigation[4], 5)]
        : null,
    keyboard:
      keyboard[0] >= 4 && keyboard[1] >= 1
        ? [keyboard[0], keyboard[1], keyboard[2], keyboard[3], keyboard[4], Math.min(keyboard[5], 5)]
        : null
  };
}

export function checkRefinement(refinement) {
  if (refinement?.format !== REFINEMENT_FORMAT) throw new TypeError('Unknown model refinement.');
  for (const [name, count] of [
    ['navigation', 3],
    ['keyboard', 6]
  ]) {
    const fit = refinement[name];
    if (
      !Array.isArray(fit?.weights) ||
      fit.weights.length !== count ||
      ![fit.intercept, ...fit.weights].every(Number.isFinite)
    ) {
      throw new TypeError('Invalid ' + name + ' model refinement.');
    }
  }
  return refinement;
}

export function refineProbabilities(probabilities, features, refinement) {
  const inputs = calibrationInputs(features);
  // Verified progress and known waiting both take precedence over ambiguous repetitions.
  if (features[indices.navigation[4]] < 1.5 || features[loadingIndex]) {
    return probabilities;
  }
  let suggestion = null;
  let score =
    probabilities.blocked + probabilities.lost + probabilities.confused + probabilities.frustrated;
  for (const [group, label] of [
    ['navigation', 'lost'],
    ['keyboard', 'confused']
  ]) {
    const vector = inputs[group];
    if (!vector) continue;
    const { intercept, weights } = refinement[group];
    const next =
      1 /
      (1 + Math.exp(-vector.reduce((logit, value, index) => logit + value * weights[index], intercept)));
    // Keep weak case-specific signals from nudging the baseline's class probabilities.
    if (next < 0.65 || next <= score) continue;
    suggestion = label;
    score = next;
  }
  if (!suggestion) return probabilities;

  const quiet = probabilities.none + probabilities.waiting;
  const ratio = quiet ? (1 - score) / quiet : 0;
  return {
    ...probabilities,
    none: probabilities.none * ratio,
    waiting: probabilities.waiting * ratio,
    [suggestion]: probabilities[suggestion] + quiet - (1 - score)
  };
}
