import { loadRefinedModel } from '../src/load-model.js';

export async function loadModel() {
  try {
    return await loadRefinedModel('../model/interaction-friction-v2.json', '../model/interaction-friction-v3.json');
  } catch {
    // Keep the interaction labs usable when only their rules are available.
  }
  return null;
}

export function renderModelReading(element, reading) {
  const probabilities = reading.probabilities;
  let label = reading.isModelLoaded ? 'Waiting for input.' : 'Model unavailable. The counters still work.';
  if (probabilities) {
    const [className] = Object.entries(probabilities).reduce((best, item) => best[1] >= item[1] ? best : item);
    const score = probabilities.blocked + probabilities.confused + probabilities.lost + probabilities.frustrated;
    label = 'Model v3 · ' + className + ' · help score ' + Math.round(score * 100) + '%';
    if (reading.decisionPaused) label += ' · Waiting for page response';
  }
  if (element.textContent !== label) element.textContent = label;
}
