import { sanitizeInteraction, summarizeDocumentVisits } from '../src/interaction.js';
import { RESPONSE_COUNTS, RESPONSE_STATES } from '../src/model-features.js';

export const TRACE_FORMAT = 'interaction-friction-traces-v1';
import { REFINED_MODEL_ID } from '../src/refinement.js';

export const MODEL_ID = REFINED_MODEL_ID;
export const PAGE_RESPONSE_VERSION = 1;
export const SAMPLE_INTERVAL_MS = 250;
export const POLICY = Object.freeze({
  ruleThreshold: 0.85,
  modelThreshold: 0.65,
  modelHoldMs: 500,
  matchEarlyMs: 2000,
  matchLateMs: 10_000
});
const PROBABILITY_KEYS = ['none', 'blocked', 'lost', 'confused', 'waiting', 'frustrated'];
const FAST_KINDS = ['disabled', 'rage', 'shake', 'orbit'];
const round = (value) => Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
const probabilityMass = (value) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

export function toSample(reading, t, step) {
  const probabilities = reading.probabilities;
  const interaction = sanitizeInteraction(reading.interaction);
  const response = reading.pageResponse;
  const pageResponse = RESPONSE_STATES.includes(response?.state)
    ? { state: response.state, ...Object.fromEntries(RESPONSE_COUNTS.map((name) =>
      [name, Number.isInteger(response[name]) && response[name] >= 0 ? Math.min(response[name], 4096) : 0])) }
    : null;
  return {
    t: Math.max(0, Math.round(t)),
    step,
    features: reading.features?.map(Math.fround) ?? null,
    probabilities: probabilities
      ? Object.fromEntries(PROBABILITY_KEYS.map((key) => [key, probabilityMass(probabilities[key])])) : null,
    fastKind: FAST_KINDS.includes(reading.fastKind) ? reading.fastKind : null,
    fast: round(reading.fast),
    reaction: round(reading.reaction),
    active: Boolean(reading.features) && reading.mood !== 'away',
    ...(reading.navigationOnly === true && { navigationOnly: true }),
    ...(reading.decisionPaused === true && { decisionPaused: true }),
    ...(pageResponse && { pageResponse }),
    ...(interaction && { interaction })
  };
}

function signals(sample) {
  const p = sample.probabilities;
  const model = p ? p.blocked + p.lost + p.confused + p.frustrated : 0;
  const eligible = sample.active && sample.pageResponse?.state !== 'loading' && !sample.decisionPaused;
  return {
    model,
    modelCandidate: eligible && model >= POLICY.modelThreshold,
    ruleCandidate: eligible && sample.fastKind === 'disabled' && sample.fast >= POLICY.ruleThreshold
  };
}

export function countSignals(run) {
  const episodes = { rules: [], model: [] };
  let ruleOn = false;
  let modelOn = false;
  let modelStart = null;
  let previous;
  for (const sample of run.samples) {
    if (!previous || previous.step !== sample.step || sample.t - previous.t > 1000) {
      ruleOn = false;
      modelOn = false;
      modelStart = null;
    }
    const { modelCandidate, ruleCandidate } = signals(sample);
    if (ruleCandidate && !ruleOn) episodes.rules.push(sample.t);
    ruleOn = ruleCandidate;
    if (modelCandidate) {
      modelStart ??= sample.t;
      if (!modelOn && sample.t - modelStart >= POLICY.modelHoldMs) {
        episodes.model.push(sample.t);
        modelOn = true;
      }
    } else {
      modelStart = null;
      modelOn = false;
    }
    previous = sample;
  }
  return episodes;
}

function helpWindows(markers, elapsedMs) {
  const windows = [];
  let open;
  for (const marker of markers) {
    if (marker.type === 'need-help' && open === undefined) open = marker.t;
    if (marker.type === 'recovered' && open !== undefined) {
      windows.push({ start: open, end: marker.t });
      open = undefined;
    }
  }
  if (open !== undefined) windows.push({ start: open, end: elapsedMs });
  return windows;
}

function assess(times, windows, confirmed) {
  if (!confirmed) return { candidates: times.length, matched: null, missed: null, unmatched: null, leadOrDelayMs: [] };
  const matchedWindows = new Set();
  let unmatched = 0;
  const leadOrDelayMs = [];
  for (const time of times) {
    const index = windows.findIndex((window, i) => !matchedWindows.has(i)
      && time >= window.start - POLICY.matchEarlyMs
      && time <= Math.min(window.end, window.start + POLICY.matchLateMs));
    if (index < 0) {
      unmatched++;
    } else {
      matchedWindows.add(index);
      leadOrDelayMs.push(time - windows[index].start);
    }
  }
  return {
    candidates: times.length,
    matched: matchedWindows.size,
    missed: windows.length - matchedWindows.size,
    unmatched,
    leadOrDelayMs
  };
}

export function summarize(run) {
  const episodes = countSignals(run);
  const windows = helpWindows(run.markers, run.elapsedMs);
  const confirmed = (run.label === 'no-help' && windows.length === 0)
    || (run.label === 'marked' && windows.length > 0);
  const latest = run.samples.at(-1);
  const documentNavigation = summarizeDocumentVisits(run.markers);
  return {
    sampleCount: run.samples.length,
    activeSamples: run.samples.filter((sample) => sample.active).length,
    helpMoments: windows.length,
    documentNavigation,
    labeled: confirmed && run.status === 'complete',
    lastModelScore: latest ? round(signals(latest).model) : null,
    lastRuleScore: latest?.fast ?? null,
    rules: assess(episodes.rules, windows, confirmed && run.status === 'complete'),
    model: assess(episodes.model, windows, confirmed && run.status === 'complete'),
    episodeTimes: episodes
  };
}

export function sanitizeSamples(input, currentStep, featureCount, maxTime) {
  if (!Array.isArray(input) || input.length > 40) return [];
  return input.flatMap((value) => {
    if (!value || value.step !== currentStep || !Number.isFinite(value.t)
      || value.t < 0 || value.t > maxTime) return [];
    const features = Array.isArray(value.features) && value.features.length === featureCount
      && value.features.every(Number.isFinite) ? value.features : null;
    const probabilities = value.probabilities;
    const validProbabilities = probabilities
      && PROBABILITY_KEYS.every((key) => Number.isFinite(probabilities[key]));
    return [toSample({
      features,
      probabilities: validProbabilities
        ? Object.fromEntries(PROBABILITY_KEYS.map((key) => [key, probabilityMass(probabilities[key])])) : null,
      fastKind: value.fastKind, fast: probabilityMass(value.fast), reaction: probabilityMass(value.reaction),
      mood: value.active ? null : 'away',
      pageResponse: value.pageResponse,
      interaction: value.interaction,
      navigationOnly: value.navigationOnly,
      decisionPaused: value.decisionPaused
    }, value.t, currentStep)];
  });
}
