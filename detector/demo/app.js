import { loadRefinedModel } from '../src/load-model.js';
import { createFrictionEstimator, createFrictionReader } from '../src/reader.js';
import { CLASSES } from '../src/model.js';
import { FEATURE_NAMES } from '../src/signals.js';
import { profile, scenario } from '../training/scenarios.js';

const byId = (id) => document.getElementById(id);
const label = (word) => word.replace(/^./, (char) => char.toUpperCase());
const percent = (value) => Math.round(value * 100) + '%';
const destination = byId('destination');
const exportButton = byId('export');
const preview = byId('preview');
const hint = byId('hint');
const mode = byId('mode');
let reader;
let model = null;
let replayTimer;
let previewTimer;
let dismissed = false;

const probabilityRows = CLASSES.map((name) => {
  const row = document.createElement('li');
  const title = document.createElement('span');
  const bar = document.createElement('progress');
  const value = document.createElement('output');
  title.textContent = label(name);
  bar.setAttribute('aria-label', title.textContent);
  bar.max = 1;
  bar.value = 0;
  value.textContent = '—';
  row.append(title, bar, value);
  byId('probabilities').append(row);
  return { name, bar, value };
});

const featureRows = FEATURE_NAMES.map((name) => {
  const wrapper = document.createElement('div');
  const title = document.createElement('dt');
  const value = document.createElement('dd');
  title.textContent = name.replace(/([A-Z])/g, ' $1').toLowerCase();
  value.textContent = '—';
  wrapper.append(title, value);
  byId('features').append(wrapper);
  return value;
});

function render(reading, replay = false) {
  byId('reading').textContent = reading.mood ? label(reading.mood) : 'Quiet';
  byId('fast').textContent = reading.fastKind ? label(reading.fastKind) + ' · ' + percent(reading.fast) : 'None';
  byId('strength').textContent = percent(reading.reaction);
  byId('reaction').value = reading.reaction;
  for (const { name, bar, value } of probabilityRows) {
    const probability = reading.probabilities?.[name];
    bar.value = probability ?? 0;
    value.textContent = probability === undefined ? '—' : percent(probability);
  }
  if (byId('features').open) {
    featureRows.forEach((value, index) => {
      value.textContent = reading.features?.[index]?.toFixed(2) ?? '—';
    });
  }
  const blockedExport = exportButton.getAttribute('aria-disabled') === 'true';
  const busy = preview.getAttribute('aria-busy') === 'true';
  if (!replay && !dismissed && !busy && blockedExport && reading.fastKind === 'disabled' && reading.fast >= 0.85) {
    byId('hint-text').textContent = 'Choose a destination to unlock Export report.';
    hint.hidden = false;
  }
}

function updateExport() {
  const blocked = !destination.value;
  exportButton.setAttribute('aria-disabled', String(blocked));
  if (!blocked) {
    hint.hidden = true;
    destination.removeAttribute('data-highlighted');
    reader?.markStep();
    dismissed = false;
  }
}

destination.addEventListener('change', updateExport);
byId('report').addEventListener('submit', (event) => {
  event.preventDefault();
  if (exportButton.getAttribute('aria-disabled') === 'true') return;
  byId('task-status').textContent = 'Report exported to ' + destination.selectedOptions[0].textContent + '.';
  reader?.reportProgress();
});

preview.addEventListener('click', () => {
  if (preview.getAttribute('aria-busy') === 'true') return;
  preview.setAttribute('aria-busy', 'true');
  byId('task-status').textContent = 'Loading the report preview…';
  previewTimer = setTimeout(() => {
    preview.setAttribute('aria-busy', 'false');
    byId('task-status').textContent = 'Preview ready. The report contains 12 rows.';
    reader?.reportProgress();
  }, 2500);
});

byId('help').addEventListener('click', () => {
  destination.setAttribute('data-highlighted', '');
  destination.focus();
});

byId('dismiss').addEventListener('click', () => {
  dismissed = true;
  hint.hidden = true;
});

function startLive() {
  clearInterval(replayTimer);
  byId('live').hidden = true;
  reader?.start();
  mode.textContent = model ? 'Live input' : 'Live rules only';
}

byId('live').addEventListener('click', startLive);
byId('reset').addEventListener('click', () => {
  clearTimeout(previewTimer);
  reader?.stop();
  byId('report').reset();
  preview.setAttribute('aria-busy', 'false');
  hint.hidden = true;
  dismissed = false;
  destination.removeAttribute('data-highlighted');
  byId('task-status').textContent = '';
  updateExport();
  startLive();
});

for (const button of document.querySelectorAll('[data-example]')) {
  button.addEventListener('click', () => {
    reader?.stop();
    clearInterval(replayTimer);
    hint.hidden = true;
    byId('live').hidden = false;
    const name = button.dataset.example;
    mode.textContent = 'Replay · ' + label(name);
    const person = profile(782379);
    const { now, events } = scenario(name, person, 73514);
    const estimator = createFrictionEstimator({ model, initialBaseline: person.baseline });
    let offset = now - 4600;
    let cursor = 0;
    const tick = () => {
      while (cursor < events.length && events[cursor].t <= offset) estimator.record(events[cursor++]);
      render(estimator.sample(offset), true);
      if (offset >= now) clearInterval(replayTimer);
      else offset = Math.min(now, offset + 66);
    };
    tick();
    replayTimer = setInterval(tick, 33);
  });
}

try {
  model = await loadRefinedModel('../model/interaction-friction-v2.json', '../model/interaction-friction-v3.json');
} catch {
  byId('load-error').hidden = false;
  byId('load-error').textContent = 'The model file could not load. Live rules still work.';
}

reader = createFrictionReader({ model, onReading: render });
startLive();
