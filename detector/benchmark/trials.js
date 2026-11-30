import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { percentile } from './model.js';

const arms = ['manual', 'proactive'];
const sources = ['local-preset', 'gemini-nano', 'gemini-cloud', 'none'];
const starts = ['fresh-context', 'warm'];

function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return { n: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
}

function elapsed(times, from, to) {
  if (times[from] === undefined || times[to] === undefined) return null;
  const value = times[to] - times[from];
  if (value < 0) throw Error(to + ' precedes ' + from);
  return value;
}

function summarize(trials) {
  const timing = (from, to) => distribution(trials.map(({ times }) => elapsed(times, from, to)));
  const count = (key, value = true) => trials.filter((trial) => trial[key] === value).length;
  return {
    trials: trials.length,
    completed: count('completed'),
    accepted: count('accepted'),
    unsolicited: count('unsolicited'),
    correctCue: count('correctCue'),
    incorrectCue: count('correctCue', false),
    timedOut: count('timedOut'),
    fallback: count('fallback'),
    durationMs: timing('taskStarted', 'taskEnded'),
    acceptToContextMs: timing('accepted', 'contextReady'),
    requestMs: timing('requestStarted', 'responseReceived'),
    acceptToHighlightMs: timing('accepted', 'highlightFrame'),
    highlightToProgressMs: timing('highlightFrame', 'progress')
  };
}

export function benchmarkTrials(trials) {
  if (!Array.isArray(trials) || !trials.length)
    throw Error('Expected a nonempty JSON array of trial records.');
  const pairs = new Map();
  const ids = new Set();
  for (const trial of trials) {
    if (
      typeof trial.id !== 'string' ||
      !trial.id ||
      ids.has(trial.id) ||
      !arms.includes(trial.arm) ||
      !sources.includes(trial.source) ||
      !starts.includes(trial.start) ||
      !['completed', 'accepted', 'unsolicited', 'timedOut', 'fallback'].every(
        (key) => typeof trial[key] === 'boolean'
      ) ||
      ![true, false, null].includes(trial.correctCue) ||
      !trial.times ||
      !Object.values(trial.times).every((value) => Number.isFinite(value) && value >= 0) ||
      !['taskStarted', 'taskEnded'].every((key) => Number.isFinite(trial.times[key]))
    ) {
      throw Error('Invalid or duplicate trial: ' + trial.id);
    }
    ids.add(trial.id);
    if (trial.pair !== undefined) {
      if (!trial.participant || !trial.pair) throw Error('A pair needs a participant and pair code.');
      const key = JSON.stringify([trial.participant, trial.pair]);
      if (!pairs.has(key)) pairs.set(key, {});
      const pair = pairs.get(key);
      if (pair[trial.arm]) throw Error('Duplicate arm in a participant pair: ' + key);
      pair[trial.arm] = trial;
    }
  }
  const completePairs = [...pairs.values()].filter((pair) => pair.manual && pair.proactive);
  return {
    arms: Object.fromEntries(
      arms.map((arm) => [arm, summarize(trials.filter((trial) => trial.arm === arm))])
    ),
    runtime: Object.fromEntries(
      sources.flatMap((source) =>
        starts.flatMap((start) => {
          const entries = trials.filter((trial) => trial.source === source && trial.start === start);
          return entries.length ? [[source + '/' + start, summarize(entries)]] : [];
        })
      )
    ),
    pairs: {
      complete: completePairs.length,
      incomplete: pairs.size - completePairs.length,
      completionWinsProactive: completePairs.filter(
        ({ manual, proactive }) => !manual.completed && proactive.completed
      ).length,
      completionWinsManual: completePairs.filter(
        ({ manual, proactive }) => manual.completed && !proactive.completed
      ).length,
      proactiveMinusManualMsAmongJointCompletions: distribution(
        completePairs
          .filter(({ manual, proactive }) => manual.completed && proactive.completed)
          .map(
            ({ manual, proactive }) =>
              elapsed(proactive.times, 'taskStarted', 'taskEnded') -
              elapsed(manual.times, 'taskStarted', 'taskEnded')
          )
      )
    }
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const files = process.argv.slice(2);
  if (!files.length) throw Error('Usage: node benchmark/trials.js trial-results.json ...');
  const inputs = await Promise.all(files.map(async (file) => JSON.parse(await readFile(file, 'utf8'))));
  for (const input of inputs) {
    if (!Array.isArray(input)) throw Error('Expected a JSON array in each trial results file.');
  }
  console.log(JSON.stringify(benchmarkTrials(inputs.flat()), null, 2));
}
