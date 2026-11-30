import { installEventRecorder } from './events.js';
import { summarizeInteractions, waitingAfterCorrection } from './interaction.js';
import { checkModel, EXTENDED_MODEL_FORMAT, predict } from './model.js';
import { extendFeatures } from './model-features.js';
import {
  clamp01, DEFAULT_BASELINE, extractFeatures, fastSignals, HISTORY_MS, updateBaseline
} from './signals.js';

export const MODEL_INTERVAL_MS = 250;
export const READING_INTERVAL_MS = 66;
const REACTION_START = 0.30;
const REACTION_FULL = 0.65;
const HELP_TYPES = ['frustrated', 'confused', 'lost'];
const USER_EVENTS = new Set(['move', 'press', 'scroll', 'edit', 'focus', 'key-action', 'input-edit', 'drag', 'form-submit']);

function dominant(probabilities, fast) {
  const moods = {
    frustrated: (probabilities?.frustrated ?? 0) + (probabilities?.blocked ?? 0),
    confused: probabilities?.confused ?? 0,
    lost: probabilities?.lost ?? 0
  };
  const modelScore = Object.values(moods).reduce((total, probability) => total + probability, 0);
  const score = Math.max(modelScore, fast.score);
  if (score < 0.20) return { mood: null, score };
  if (fast.score >= modelScore) return { mood: fast.kind === 'orbit' ? 'confused' : 'frustrated', score };
  const mood = HELP_TYPES.reduce((best, candidate) => moods[candidate] > moods[best] ? candidate : best);
  return { mood, score };
}

export function createFrictionEstimator({ model = null, initialBaseline } = {}) {
  if (model) checkModel(model);
  const extended = model?.format === EXTENDED_MODEL_FORMAT;
  const baseline = { ...DEFAULT_BASELINE };
  for (const key of Object.keys(baseline)) {
    const value = initialBaseline?.[key];
    if (Number.isFinite(value) && value > 0) baseline[key] = value;
  }
  let events = [];
  let lastSample;
  let lastInference = -Infinity;
  let lastEvidence = -Infinity;
  let previousScore = 0;
  let visible = true;
  let lastActivity = -Infinity;
  let lastDocumentNavigation = -Infinity;
  let outsideSince = Infinity;
  let probabilities = null;
  let features = null;
  let interaction = null;
  let lastInteraction = -Infinity;
  let level = 0;
  let label = null;

  function record(event) {
    if (event.type === 'visibility') {
      visible = event.visible;
      if (!visible) reset();
      return;
    }
    if (!visible) return;
    if (event.type === 'step') reset();
    if (event.type === 'pointerPresence') {
      outsideSince = event.inside ? Infinity : event.t;
      return;
    }
    if (model?.refinement && event.type === 'navigation' && event.kind === 'document' && !event.initial) {
      lastDocumentNavigation = event.t;
    }
    if (USER_EVENTS.has(event.type) || event.type === 'navigation' && !event.initial && event.kind !== 'document') {
      lastActivity = event.t;
      outsideSince = Infinity;
    }
    events.push(event);
  }

  function reset() {
    events = [];
    lastSample = undefined;
    lastInference = -Infinity;
    lastEvidence = -Infinity;
    lastActivity = -Infinity;
    lastDocumentNavigation = -Infinity;
    outsideSince = Infinity;
    probabilities = null;
    features = null;
    interaction = null;
    lastInteraction = -Infinity;
    previousScore = 0;
    level = 0;
    label = null;
  }

  function sample(now) {
    const elapsed = lastSample === undefined ? READING_INTERVAL_MS : Math.max(0, now - lastSample);
    lastSample = now;
    events = events.filter((event) => now - event.t <= HISTORY_MS).slice(-4096);
    const inactiveFor = now - lastActivity;
    const away = !visible || now - outsideSince >= 900
      || (lastActivity !== -Infinity && inactiveFor >= 15_000);
    if (visible && now - lastInteraction >= MODEL_INTERVAL_MS) {
      interaction = summarizeInteractions(events, now);
      lastInteraction = now;
    }
    // A recurring document visit is observable on arrival, before the next click or scroll.
    const navigationOnly = !away && inactiveFor >= 8000 && now - lastDocumentNavigation < 2000
      && interaction?.navigation.backtracks >= 2;
    const active = !away && (inactiveFor < 8000 || navigationOnly);
    const fast = active ? fastSignals(events, now, baseline) : { score: 0, kind: null };
    if (!active) {
      probabilities = null;
      features = null;
      lastInference = -Infinity;
    } else if (now - lastInference >= MODEL_INTERVAL_MS) {
      features = extractFeatures(events, now, baseline, fast);
      probabilities = model ? predict(model, extended
        ? extendFeatures(features, interaction, fast.pageResponse) : features) : null;
      if (fast.score < 0.20 && (!model || probabilities.none > 0.60)) updateBaseline(baseline, features);
      lastInference = now;
    }
    const decisionPaused = fast.pageResponse?.state === 'loading' || (extended && waitingAfterCorrection(events, now));
    const { mood, score } = decisionPaused ? { mood: null, score: 0 } : dominant(probabilities, fast);
    if (decisionPaused) {
      level = 0;
      label = null;
    }
    if (score >= REACTION_START && (score >= previousScore || label === null)) lastEvidence = now;
    previousScore = score;
    const target = clamp01((score - REACTION_START) / (REACTION_FULL - REACTION_START));
    if (target > level || now - lastEvidence >= 1000) {
      const timeConstant = target > level ? 120 : active ? 3400 : 25_000;
      level += (target - level) * (1 - Math.exp(-elapsed / timeConstant));
    }
    if (mood && (target >= level || now - lastEvidence >= 1000)) label = mood;
    if (!mood && level < 0.04) label = null;
    return {
      mood: away ? 'away' : label ?? (active ? mood : null),
      score,
      reaction: away ? 0 : level,
      probabilities,
      fast: fast.score,
      fastKind: fast.kind,
      fastScores: fast.scores ?? null,
      pageResponse: fast.pageResponse ?? null,
      interaction,
      decisionPaused,
      navigationOnly,
      features,
      isModelLoaded: Boolean(model)
    };
  }

  return { record, sample, reset, baseline: () => ({ ...baseline }) };
}

export function createFrictionReader({ root = document, model = null, onReading = () => {}, baselineStorageKey = null, documentVisits = [] } = {}) {
  const doc = root.ownerDocument ?? root;
  const win = doc.defaultView;
  function readBaseline() {
    if (!baselineStorageKey) return null;
    try {
      return JSON.parse(win.localStorage.getItem(baselineStorageKey));
    } catch {
      return null;
    }
  }
  const estimator = createFrictionEstimator({ model, initialBaseline: readBaseline() });
  let unsubscribe;
  let timer;
  let reading;
  let lastSave;
  const now = () => win.performance.now();

  function saveBaseline() {
    if (!baselineStorageKey) return;
    try {
      win.localStorage.setItem(baselineStorageKey, JSON.stringify(estimator.baseline()));
    } catch {
      // Storage may be unavailable in this page context.
    }
  }

  return {
    start() {
      if (unsubscribe) return;
      estimator.record({ type: 'visibility', visible: !doc.hidden, t: now() });
      for (const [index, visit] of documentVisits.entries()) {
        estimator.record({ type: 'navigation', kind: 'document', id: visit.routeId, t: visit.t, initial: index === 0 });
      }
      unsubscribe = installEventRecorder(root, estimator.record, now);
      lastSave = now();
      timer = win.setInterval(() => {
        reading = estimator.sample(now());
        onReading(reading);
        if (now() - lastSave >= 10_000) {
          saveBaseline();
          lastSave = now();
        }
      }, READING_INTERVAL_MS);
    },
    stop() {
      if (!unsubscribe) return;
      win.clearInterval(timer);
      unsubscribe();
      unsubscribe = undefined;
      saveBaseline();
      estimator.reset();
      reading = undefined;
    },
    markStep() {
      if (unsubscribe) estimator.record({ type: 'step', t: now() });
    },
    reportProgress() {
      if (unsubscribe) estimator.record({ type: 'progress', t: now() });
    },
    get reading() { return reading; }
  };
}
