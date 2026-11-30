import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { POLICY, summarize, TRACE_FORMAT } from './metrics.js';

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function analyzeExports(exports) {
  const runs = new Map();
  for (const data of exports) {
    if (data.format !== TRACE_FORMAT || !Array.isArray(data.runs)) throw new Error('This file is not a recorder export.');
    for (const run of data.runs) {
      if (run.id && (!runs.has(run.id) || run.samples.length > runs.get(run.id).samples.length)) runs.set(run.id, run);
    }
  }
  const details = [...runs.values()].map((run) => ({
    id: run.id,
    site: run.siteCode,
    task: run.taskCode,
    model: run.model ?? 'synthetic-gbdt-v1',
    status: run.status,
    label: run.label,
    outcome: run.outcome,
    durationMs: run.elapsedMs,
    markers: run.markers,
    ...summarize(run)
  }));
  const labeled = details.filter((run) => run.labeled && run.sampleCount > 0);
  const total = (rows, get) => rows.reduce((sum, row) => sum + get(row), 0);
  const browserTimeMinutes = total(labeled, (run) => run.durationMs) / 60_000;
  const comparisons = {};
  for (const name of ['rules', 'model']) {
    const matched = total(labeled, (run) => run[name].matched);
    const missed = total(labeled, (run) => run[name].missed);
    const unmatched = total(labeled, (run) => run[name].unmatched);
    const leadOrDelay = labeled.flatMap((run) => run[name].leadOrDelayMs);
    comparisons[name] = {
      matchedHelpMoments: matched,
      missedHelpMoments: missed,
      unmatchedCandidates: unmatched,
      unwantedOffersPerMinute: browserTimeMinutes ? Number((unmatched / browserTimeMinutes).toFixed(3)) : null,
      medianLeadOrDelayMs: median(leadOrDelay)
    };
  }
  return {
    runs: details.length,
    scoredRuns: labeled.length,
    needsReviewOrIncomplete: details.length - labeled.length,
    sites: new Set(details.map((run) => run.site)).size,
    modelVersions: [...new Set(details.map((run) => run.model))],
    samples: total(details, (run) => run.sampleCount),
    policy: POLICY,
    comparisons,
    details
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const paths = process.argv.slice(2);
    if (!paths.length) throw new Error('Usage: node recorder/analyze.js <friction-runs.json> [...]');
    const data = await Promise.all(paths.map(async (path) => JSON.parse(await readFile(path, 'utf8'))));
    console.log(JSON.stringify(analyzeExports(data), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
