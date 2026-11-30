import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { summarizeInteractions } from '../src/interaction.js';
import { extendFeatures } from '../src/model-features.js';
import { calibrationInputs } from '../src/refinement.js';
import { extractFeatures, fastSignals } from '../src/signals.js';

const rows = [];
const reservedSites = ['USAJOBS', 'GOVUK'];
const trace = JSON.parse(
  gunzipSync(readFileSync(new URL('../benchmark/results/pilot-traces.json.gz', import.meta.url)))
);

function add(rows, x, label, source, weight = 1) {
  for (const [group, vector] of Object.entries(calibrationInputs(x))) {
    if (vector) rows.push({ group, x: vector, label, source, weight });
  }
}

for (const run of trace.runs) {
  if (reservedSites.includes(run.siteCode)) continue;
  const start = run.markers.find(({ type }) => type === 'need-help')?.t;
  const end = run.markers.find(({ type }) => type === 'recovered')?.t ?? run.elapsedMs;
  const samples = run.samples.filter(
    (sample) =>
      sample.active &&
      !sample.decisionPaused &&
      sample.pageResponse?.state !== 'loading' &&
      (start === undefined || (sample.t >= start && sample.t <= end))
  );
  const runRows = [];
  for (const s of samples) {
    add(
      runRows,
      extendFeatures(s.features, s.interaction, s.pageResponse),
      Number(start !== undefined),
      'browser'
    );
  }
  // Weight runs, keeping the sampler frequency from deciding the fit.
  for (const group of ['navigation', 'keyboard']) {
    const groupRows = runRows.filter((row) => row.group === group);
    for (const row of groupRows) rows.push({ ...row, weight: 18 / groupRows.length });
  }
}

function trial(group, pattern, seed) {
  let state = seed;
  const random = (min, max) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return min + (state % (max - min + 1));
  };
  const events = [];
  const record = (type, t, data) => events.push({ type, t, ...data });
  let time = random(30, 250);
  const help = pattern === 'stuck';
  if (group === 'navigation') {
    const kind = ['document', 'route', 'section'][seed % 3];
    const number = help ? random(5, 8) : pattern === 'ambiguous' ? 5 : random(3, 7);
    record('navigation', time, { kind, id: 1, initial: true });
    for (let i = 1; i <= number; i++) {
      const id = pattern === 'direct' ? i + 1 : (i % 2) + 1;
      time += random(430, 930);
      record('navigation', time, { kind, id });
      if (pattern === 'progress' && i % 2 === 1) record('progress', time + 70, { kind: 'verified' });
      if (pattern === 'brief' && i === 3) break;
    }
  } else {
    const number = help ? random(7, 12) : pattern === 'ambiguous' ? 7 : random(5, 12);
    const controls = pattern === 'direct' ? 20 : random(3, 5);
    for (let i = 0; i < number; i++) {
      time += random(110, 250);
      record('key-action', time, { kind: 'widgetArrows', repeat: pattern === 'held' && i > 0 });
      record('focus', time + 16, { id: (i % controls) + 1, navigation: 'widgetArrows' });
      if (pattern === 'progress' && i === number - 1) {
        record('key-action', time + 19, { kind: 'enterActivate' });
        record('navigation', time + 31, { kind: 'section', id: i });
      }
      if (pattern === 'brief' && i === 4) break;
    }
  }
  const observed = time + random(220, 650);
  const fast = fastSignals(events, observed);
  const vector = extendFeatures(
    extractFeatures(events, observed, undefined, fast),
    summarizeInteractions(events, observed),
    fast.pageResponse
  );
  add(rows, vector, Number(help), 'simulated', pattern === 'ambiguous' ? 0.25 : 1);
}

for (const group of ['navigation', 'keyboard']) {
  const patterns =
    group === 'keyboard'
      ? ['stuck', 'direct', 'progress', 'brief', 'held', 'ambiguous']
      : ['stuck', 'direct', 'progress', 'brief', 'ambiguous'];
  for (let seed = 101; seed <= 230; seed++) {
    for (const pattern of patterns) trial(group, pattern, seed);
  }
}
console.log(JSON.stringify({ reservedSites, rows }));
