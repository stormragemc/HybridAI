import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { POLICY, summarize, TRACE_FORMAT } from '../recorder/metrics.js';
import { loadModels, percentile, replayProbabilities } from './model.js';

function exposureMs(run) {
  let total = 0;
  for (let i = 1; i < run.samples.length; i++) {
    const from = run.samples[i - 1];
    const to = run.samples[i];
    const delta = to.t - from.t;
    if (from.step === to.step && delta > 0 && delta <= 1000) total += delta;
  }
  return total;
}

function aggregate(rows, version) {
  const totals = { matched: 0, missed: 0, unwanted: 0, hours: 0 };
  const relativeTimes = [];
  for (const row of rows) {
    const m = row.scores[version];
    totals.matched += m.matched;
    totals.missed += m.missed;
    totals.unwanted += m.unmatched;
    totals.hours += row.exposureMs / 3_600_000;
    relativeTimes.push(...m.leadOrDelayMs);
  }
  relativeTimes.sort((a, b) => a - b);
  return {
    ...totals,
    recall: totals.matched + totals.missed ? totals.matched / (totals.matched + totals.missed) : null,
    precision:
      totals.matched + totals.unwanted ? totals.matched / (totals.matched + totals.unwanted) : null,
    unwantedOffersPerHour: totals.hours ? totals.unwanted / totals.hours : null,
    medianLeadOrDelayMs: percentile(relativeTimes, 0.5),
    p95LeadOrDelayMs: percentile(relativeTimes, 0.95)
  };
}

function intervals(rows) {
  const groups = new Map();
  for (const row of rows) {
    const unit = row.participant ?? row.id;
    if (!groups.has(unit)) groups.set(unit, []);
    groups.get(unit).push(row);
  }
  const clusters = [...groups.values()];
  if (clusters.length < 2) return null;
  let seed = 272_019;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const values = Object.fromEntries(Object.keys(rows[0].scores).map((version) => [version, []]));
  for (let i = 0; i < 1000; i++) {
    const sampled = clusters.flatMap(() => clusters[Math.floor(random() * clusters.length)]);
    for (const version of Object.keys(values)) values[version].push(aggregate(sampled, version));
  }
  const bounds = (entries, key) => {
    const numbers = entries
      .map((row) => row[key])
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    return numbers.length ? [percentile(numbers, 0.025), percentile(numbers, 0.975)] : null;
  };
  return {
    method: '95% percentile bootstrap, 1,000 resamples',
    unit: rows.every((row) => row.participant)
      ? 'participant'
      : 'participant where given, otherwise run',
    units: clusters.length,
    values: Object.fromEntries(
      Object.entries(values).map(([version, entries]) => [
        version,
        {
          recall: bounds(entries, 'recall'),
          unwantedOffersPerHour: bounds(entries, 'unwantedOffersPerHour')
        }
      ])
    )
  };
}

export function benchmarkSessions(files) {
  const models = loadModels();
  const runs = new Map();
  let missingFeatureRuns = 0;
  let unscoredRuns = 0;
  for (const { participant, data } of files) {
    if (data.format !== TRACE_FORMAT || !Array.isArray(data.runs))
      throw Error('Expected a recorder JSON export.');
    for (const run of data.runs) {
      const earlier = runs.get(run.id);
      if (earlier?.participant && participant && earlier.participant !== participant) {
        throw Error('Same run ID assigned to two participants: ' + run.id);
      }
      if (!earlier || (run.samples?.length ?? 0) > (earlier.run.samples?.length ?? 0)) {
        runs.set(run.id, { participant: participant ?? earlier?.participant, run });
      } else if (participant && !earlier.participant) {
        earlier.participant = participant;
      }
    }
  }
  const rows = [];
  for (const { run, participant } of runs.values()) {
    if (!run.samples?.length || !summarize(run).labeled || !exposureMs(run)) {
      unscoredRuns++;
      continue;
    }
    const active = run.samples.filter((sample) => sample.active);
    if (
      !active.length ||
      active.some((sample) => !sample.features || !sample.interaction || !sample.pageResponse)
    ) {
      missingFeatureRuns++;
      continue;
    }
    const scores = { rules: summarize(run).rules };
    for (const version of Object.keys(models)) {
      const samples = run.samples.map((sample) => ({
        ...sample,
        active: sample.active && (version === 'v3' || !sample.navigationOnly),
        decisionPaused: version !== 'v1' && sample.decisionPaused,
        probabilities: replayProbabilities(models, version, sample)
      }));
      scores[version] = summarize({ ...run, samples }).model;
    }
    rows.push({
      id: run.id,
      participant,
      site: run.siteCode,
      outcome: run.outcome,
      exposureMs: exposureMs(run),
      scores
    });
  }
  return {
    policy: POLICY,
    uniqueRuns: runs.size,
    scoredRuns: rows.length,
    unscoredRuns,
    missingFeatureRuns,
    comparisons: Object.fromEntries(
      ['rules', ...Object.keys(models)].map((version) => [version, aggregate(rows, version)])
    ),
    confidence: intervals(rows),
    rows
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const arguments_ = process.argv.slice(2);
  if (!arguments_.length) throw Error('Usage: node benchmark/sessions.js [P01=]export.json ...');
  const files = await Promise.all(
    arguments_.map(async (argument) => {
      const match = argument.match(/^([A-Za-z0-9_-]+)=(.+)$/);
      return {
        participant: match?.[1],
        data: JSON.parse(await readFile(match?.[2] ?? argument, 'utf8'))
      };
    })
  );
  console.log(JSON.stringify(benchmarkSessions(files), null, 2));
}
