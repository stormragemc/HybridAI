import assert from 'node:assert/strict';
import test from 'node:test';
import { benchmarkSessions } from '../benchmark/sessions.js';
import { benchmarkTrials } from '../benchmark/trials.js';
import { countSignals, TRACE_FORMAT } from '../recorder/metrics.js';
import { emptyInteraction } from '../src/interaction.js';

const response = {
  state: 'none',
  loadingStarts: 0,
  loadingEnds: 0,
  validation: 0,
  relatedChanges: 0,
  unrelatedChanges: 0
};
const sample = (t, extra = {}) => ({
  t,
  step: 1,
  active: true,
  features: Array(43).fill(0),
  interaction: emptyInteraction(),
  pageResponse: response,
  fast: 0,
  fastKind: null,
  ...extra
});
const run = (id, label, markers, samples) => ({
  id,
  siteCode: 'QA',
  label,
  status: 'complete',
  elapsedMs: 2000,
  outcome: 'completed',
  markers,
  samples
});

test('session comparison scores each label once and excludes gaps from browser exposure', () => {
  const pressing = { fast: 0.9, fastKind: 'disabled' };
  const positive = run(
    'a',
    'marked',
    [
      { type: 'need-help', t: 500 },
      { type: 'recovered', t: 900 }
    ],
    [sample(0), sample(250), sample(500, pressing), sample(750, pressing), sample(2000)]
  );
  const quiet = run('b', 'no-help', [], [sample(0), sample(250, pressing), sample(500)]);
  const unknown = run('c', 'unreviewed', [], [sample(0), sample(250)]);
  const missing = run('d', 'no-help', [], [sample(0, { interaction: null }), sample(250)]);
  const exportFile = { format: TRACE_FORMAT, runs: [positive, quiet, unknown, missing] };
  const result = benchmarkSessions([
    { participant: 'P01', data: exportFile },
    { participant: 'P01', data: exportFile }
  ]);
  assert.equal(result.uniqueRuns, 4);
  assert.equal(result.scoredRuns, 2);
  assert.equal(result.unscoredRuns, 1);
  assert.equal(result.missingFeatureRuns, 1);
  assert.equal(result.comparisons.rules.matched, 1);
  assert.equal(result.comparisons.rules.unwanted, 1);
  assert.equal(result.comparisons.rules.hours, 1250 / 3_600_000);
  assert.equal(result.confidence, null);
});

test('bootstrapping uses participants and model holds restart following a capture gap', () => {
  const probs = { none: 0.1, blocked: 0.9, lost: 0, confused: 0, waiting: 0, frustrated: 0 };
  const quiet = run('b', 'no-help', [], [sample(0), sample(250), sample(500)]);
  const second = run('m', 'no-help', [], [sample(0), sample(250), sample(500)]);
  const report = benchmarkSessions([
    { participant: 'P01', data: { format: TRACE_FORMAT, runs: [quiet] } },
    { participant: 'P02', data: { format: TRACE_FORMAT, runs: [second] } }
  ]);
  assert.equal(report.confidence.units, 2);
  assert.equal(report.confidence.unit, 'participant');
  assert.deepEqual(
    countSignals(
      {
        samples: [
          sample(0, { probabilities: probs }),
          sample(300, { probabilities: probs }),
          sample(1800, { probabilities: probs }),
          sample(2200, { probabilities: probs })
        ]
      }
    ).model,
    []
  );
});

test('trial comparison keeps failed runs and compares paired completions', () => {
  const base = {
    participant: 'P01',
    pair: 'A',
    source: 'gemini-cloud',
    start: 'warm',
    completed: true,
    accepted: true,
    unsolicited: false,
    timedOut: false,
    fallback: false,
    correctCue: true,
    times: {
      taskStarted: 0,
      taskEnded: 2000,
      accepted: 300,
      contextReady: 450,
      requestStarted: 460,
      responseReceived: 650,
      highlightFrame: 700,
      progress: 1200
    }
  };
  const result = benchmarkTrials([
    { ...base, id: 'm', arm: 'manual' },
    { ...base, id: 'p', arm: 'proactive', times: { ...base.times, taskEnded: 1700 } },
    {
      ...base,
      pair: 'B',
      id: 'q',
      arm: 'proactive',
      completed: false,
      timedOut: true,
      correctCue: null,
      times: { taskStarted: 0, taskEnded: 3000 }
    }
  ]);
  assert.equal(result.arms.proactive.trials, 2);
  assert.equal(result.arms.proactive.timedOut, 1);
  assert.deepEqual(result.runtime['gemini-cloud/warm'].requestMs, { n: 2, p50: 190, p95: 190 });
  assert.equal(result.pairs.complete, 1);
  assert.equal(result.pairs.incomplete, 1);
  assert.equal(result.pairs.proactiveMinusManualMsAmongJointCompletions.p50, -300);
});
