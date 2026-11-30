import { createFrictionReader } from '../src/reader.js';
import { loadModel, renderModelReading } from './model-reading.js';

const byId = (id) => document.getElementById(id);
const scenario = byId('case');
const result = byId('result');
const ambient = byId('ambient');
const reportName = byId('name');
const instructions = {
  unrelated: 'Click Attempt step three times within a second. The background widget will keep updating. Expect a repeated-click score of 0.55 or higher.',
  loading: 'Click Attempt step, then retry a few times while it loads. Expect Loading, followed by Loading ended or Page changed, with a repeated-click score of 0.00.',
  validation: 'Click Attempt step with an empty report name. Expect Validation. Enter a name such as Report and click again. Expect Page changed.'
};
const labels = {
  none: 'Try a step',
  'no-response': 'No related response',
  loading: 'Loading',
  'loading-ended': 'Loading ended',
  validation: 'Validation',
  changed: 'Page changed'
};
let pending;
let tick = 0;
let peakRetries = 0;
let lastState = 'none';
let lastUnrelated = 0;
let lastRelated = 0;

const reader = createFrictionReader({
  model: await loadModel(),
  onReading(reading) {
    renderModelReading(byId('model-reading'), reading);
    const response = reading.pageResponse;
    if (response && response.state !== 'none') {
      lastState = response.state;
      lastUnrelated = Math.max(lastUnrelated, response.unrelatedChanges);
      lastRelated = Math.max(lastRelated, response.relatedChanges);
    }
    peakRetries = Math.max(peakRetries, reading.fastScores?.rage ?? 0);
    byId('reading').textContent = labels[lastState];
    byId('retry').textContent = peakRetries.toFixed(2);
    byId('unrelated').textContent = lastUnrelated;
    byId('related').textContent = lastRelated;
  }
});

function resetCase() {
  clearTimeout(pending);
  pending = undefined;
  peakRetries = 0;
  lastState = 'none';
  lastUnrelated = 0;
  lastRelated = 0;
  byId('instructions').textContent = instructions[scenario.value];
  byId('field').hidden = scenario.value !== 'validation';
  reportName.required = scenario.value === 'validation';
  reportName.value = '';
  result.setAttribute('aria-busy', 'false');
  result.textContent = 'Ready.';
  reader.markStep();
}

scenario.addEventListener('change', resetCase);
byId('task').addEventListener('submit', (event) => {
  event.preventDefault();
  if (scenario.value === 'unrelated' || pending !== undefined) return;
  if (scenario.value === 'loading') {
    result.setAttribute('aria-busy', 'true');
    result.textContent = 'Loading report preview…';
    pending = setTimeout(() => {
      result.setAttribute('aria-busy', 'false');
      result.textContent = 'Preview ready.';
      pending = undefined;
    }, 2400);
  } else {
    result.textContent = 'Report name accepted.';
  }
});

resetCase();
reader.start();
setInterval(() => {
  if (scenario.value === 'unrelated') ambient.textContent = 'Background widget updated ' + (++tick) + ' times.';
}, 140);
