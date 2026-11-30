import assert from 'node:assert/strict';
import test from 'node:test';
import { FEATURE_NAMES } from '../src/signals.js';
import { analyzeExports } from '../recorder/analyze.js';
import { countSignals, sanitizeSamples, summarize, toSample, TRACE_FORMAT } from '../recorder/metrics.js';

function sample(t, options = {}) {
  const { rule = false, learned = false, step = 1 } = options;
  return toSample({
    features: FEATURE_NAMES.map(() => 1),
    probabilities: {
      none: learned ? 0.1 : 0.85, blocked: learned ? 0.85 : 0.1, lost: 0,
      confused: 0, waiting: 0.05, frustrated: 0
    },
    fastKind: rule ? 'disabled' : null,
    fast: rule ? 0.9 : 0,
    reaction: rule ? 0.6 : 0,
    mood: null
  }, t, step);
}

function run(samples, markers, options = {}) {
  return {
    id: 'run-1', siteCode: 'IRCC', taskCode: 'A01', status: 'complete',
    outcome: 'completed', label: 'marked', elapsedMs: 20_000,
    samples, markers, ...options
  };
}

test('exports only allowlisted numeric measurements and validates document IDs', () => {
  const measurement = {
    ...sample(500, { rule: true }),
    url: 'https://somewhere.test/private', value: 'Typed secret', cursorX: 1038, x: 121
  };
  const [record] = sanitizeSamples([measurement, { ...measurement, step: 2 }], 1, FEATURE_NAMES.length, 5000);
  assert.deepEqual(record, sample(500, { rule: true }));
  assert.equal(sanitizeSamples([measurement], 2, FEATURE_NAMES.length, 5000).length, 0);
  assert.equal(sanitizeSamples([measurement], 1, FEATURE_NAMES.length, 499).length, 0);
  assert.equal(sanitizeSamples(Array(41).fill(measurement), 1, FEATURE_NAMES.length, 5000).length, 0);
});

test('model evidence needs to persist and cannot accumulate across navigations or large gaps', () => {
  const measurements = [
    sample(1000, { learned: true }),
    sample(1250, { learned: true }),
    sample(1500, { learned: true, step: 2 }),
    sample(2800, { learned: true, step: 2 }),
    sample(3050, { learned: true, step: 2 }),
    sample(3300, { learned: true, step: 2 }),
    sample(3550, { learned: true, step: 2 })
  ];
  assert.deepEqual(countSignals(run(measurements, [])), { rules: [], model: [3300] });
});

test('known help windows count leads, missed moments and unmatched predictions', () => {
  const measurements = [
    sample(3000, { rule: true }),
    sample(4500, { learned: true }),
    sample(4750, { learned: true }),
    sample(5000, { learned: true }),
    sample(5250),
    sample(14000, { rule: true })
  ];
  const report = summarize(run(measurements, [
    { t: 4900, type: 'need-help' }, { t: 5500, type: 'recovered' },
    { t: 9000, type: 'need-help' }, { t: 10000, type: 'recovered' }
  ]));
  assert.equal(report.helpMoments, 2);
  assert.deepEqual(report.rules, { candidates: 2, matched: 1, missed: 1, unmatched: 1, leadOrDelayMs: [-1900] });
  assert.deepEqual(report.model, { candidates: 1, matched: 1, missed: 1, unmatched: 0, leadOrDelayMs: [100] });
});

test('unreviewed and interrupted runs keep observations without counting as quiet runs', () => {
  const samples = [sample(3000, { rule: true })];
  const quiet = run(samples, [], { label: 'no-help', id: 'quiet' });
  const unreviewed = run(samples, [], { label: 'unreviewed', id: 'audio' });
  const interrupted = run(samples, [], { label: 'no-help', status: 'interrupted', id: 'break' });
  const data = { format: TRACE_FORMAT, runs: [quiet, unreviewed, interrupted] };
  const report = analyzeExports([data, data]);
  assert.equal(report.runs, 3);
  assert.equal(report.scoredRuns, 1);
  assert.equal(report.needsReviewOrIncomplete, 2);
  assert.equal(report.comparisons.rules.unwantedOffersPerMinute, 3);
  assert.equal(report.comparisons.model.unwantedOffersPerMinute, 0);
  assert.equal(report.details[1].rules.unmatched, null);
});

test('a second signal before recovery is an unmatched candidate after one match', () => {
  const report = summarize(run([
    sample(2000, { rule: true }), sample(2300), sample(2600, { rule: true })
  ], [{ t: 2000, type: 'need-help' }]));
  assert.equal(report.rules.matched, 1);
  assert.equal(report.rules.unmatched, 1);
});

test('attributed loading pauses the comparison and exports only status and counters', () => {
  const during = [1000, 1250, 1500].map((t) => ({
    ...sample(t, { rule: true, learned: true }),
    pageResponse: { state: 'loading', loadingStarts: 1, rawText: 'private' }
  }));
  const clean = sanitizeSamples(during, 1, FEATURE_NAMES.length, 5000);
  assert.deepEqual(countSignals(run(clean, [])), { rules: [], model: [] });
  assert.deepEqual(clean[0].pageResponse, {
    state: 'loading', loadingStarts: 1, loadingEnds: 0, validation: 0, relatedChanges: 0, unrelatedChanges: 0
  });
});
