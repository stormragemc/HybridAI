import { INTERACTION_FIELDS } from './interaction.js';
import { FEATURE_NAMES } from './signals.js';

export const RESPONSE_STATES = Object.freeze(['none', 'no-response', 'loading', 'loading-ended', 'validation', 'changed']);
export const RESPONSE_COUNTS = Object.freeze(['loadingStarts', 'loadingEnds', 'validation', 'relatedChanges', 'unrelatedChanges']);
const COUNTERS = Object.entries(INTERACTION_FIELDS).flatMap(([group, keys]) => keys.map((key) => [group, key]));

export const EXTENDED_FEATURE_NAMES = Object.freeze([
  ...FEATURE_NAMES,
  ...RESPONSE_STATES.map((state) => 'response.state.' + state),
  ...RESPONSE_COUNTS.map((key) => 'response.' + key),
  ...COUNTERS.map(([group, key]) => group + '.' + key)
]);

export function extendFeatures(features, interaction, response) {
  const normalized = (value) => Number.isFinite(value) ? Math.max(0, Math.min(value, 4096)) : 0;
  return [
    ...features,
    ...RESPONSE_STATES.map((state) => Number((response?.state ?? 'none') === state)),
    ...RESPONSE_COUNTS.map((key) => normalized(response?.[key])),
    ...COUNTERS.map(([group, key]) => normalized(interaction?.[group]?.[key]))
  ];
}
