import { createFrictionReader } from '../src/reader.js';
import { emptyInteraction, INTERACTION_FIELDS } from '../src/interaction.js';
import { loadModel, renderModelReading } from './model-reading.js';

const byId = (id) => document.getElementById(id);
const labels = {
  keyboard: 'Keyboard navigation',
  keyIntent: 'Key intent',
  edits: 'Field edits',
  navigation: 'Navigation loops',
  pointer: 'Pointer input'
};
const signalRows = [];
for (const [group, keys] of Object.entries(INTERACTION_FIELDS)) {
  const title = document.createElement('h3');
  title.textContent = labels[group];
  const list = document.createElement('dl');
  byId('signal-groups').append(title, list);
  for (const key of keys) {
    const row = document.createElement('div');
    row.className = 'signal-row';
    const name = document.createElement('dt');
    name.textContent = key.replace(/([A-Z])/g, ' $1').toLowerCase();
    const value = document.createElement('dd');
    value.textContent = '0';
    row.append(name, value);
    list.append(row);
    signalRows.push({ group, key, value });
  }
}

let peaks = emptyInteraction();
const reader = createFrictionReader({
  model: await loadModel(),
  onReading(reading) {
    renderModelReading(byId('model-reading'), reading);
    if (!reading.interaction) return;
    for (const { group, key, value } of signalRows) {
      peaks[group][key] = Math.max(peaks[group][key], reading.interaction[group][key]);
      const next = String(peaks[group][key]);
      if (value.textContent !== next) value.textContent = next;
    }
  }
});
reader.start();

byId('reset-signals').addEventListener('click', () => {
  peaks = emptyInteraction();
  for (const { value } of signalRows) value.textContent = '0';
  reader.stop();
  reader.start();
});

const dialog = byId('keyboard-dialog');
byId('open-dialog').addEventListener('click', () => dialog.showModal());
byId('close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const [first, last] = dialog.querySelectorAll('button');
  if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});
byId('notes').addEventListener('submit', (event) => event.preventDefault());
byId('edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  byId('edit-result').textContent = 'Title accepted.';
});

const tabs = [...document.querySelectorAll('[role="tab"]')];
for (const tab of tabs) {
  tab.addEventListener('click', () => {
    for (const peer of tabs) peer.setAttribute('aria-selected', String(peer === tab));
    byId('section-content').textContent = tab.textContent + ' section';
  });
}

const strip = byId('strip');
let drag;
strip.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  drag = { id: event.pointerId, x: event.clientX, scrollLeft: strip.scrollLeft };
  strip.setPointerCapture(event.pointerId);
});
strip.addEventListener('pointermove', (event) => {
  if (drag?.id === event.pointerId && !byId('lock').checked) {
    strip.scrollLeft = drag.scrollLeft - (event.clientX - drag.x);
  }
});
for (const name of ['pointerup', 'pointercancel']) {
  strip.addEventListener(name, (event) => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
}
