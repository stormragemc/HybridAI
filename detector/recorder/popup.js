const byId = (id) => document.getElementById(id);
const start = byId('start');
const active = byId('active');
const finish = byId('finish');
const exportButton = byId('export');
const error = byId('error');
let busy = false;

async function request(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (!response?.ok) throw new Error(response?.error || 'Recorder did not respond.');
  return response;
}

function formatTime(millis) {
  const seconds = Math.floor(millis / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

async function refresh() {
  const state = await request('status');
  const run = state.active;
  const wasActive = !active.hidden;
  start.hidden = Boolean(run);
  active.hidden = !run;
  exportButton.hidden = !state.saved;
  exportButton.textContent = 'Export saved runs (' + state.saved + ')';
  if (!run) {
    byId('status').textContent = state.lastSaved ? 'Last saved run · ' + state.lastSaved : 'Ready to start';
    if (wasActive) finish.reset();
    return;
  }
  byId('status').textContent = 'Recording ' + run.siteCode + ' · ' + run.taskCode;
  byId('elapsed').textContent = formatTime(run.elapsedMs);
  byId('samples').textContent = run.summary.samples;
  byId('marks').textContent = run.markers.filter((marker) => marker.type === 'need-help').length;
  byId('detector').textContent = 'Possible offers · Rules ' + run.summary.ruleCandidates + ' · Model ' + run.summary.modelCandidates;
  const sync = run.markers.findLast((marker) => marker.type === 'audio-sync');
  byId('sync-note').textContent = sync
    ? 'Audio marker at ' + formatTime(sync.t) + ' · Say “sync ' + run.taskCode + '.”'
    : 'If recording audio, press Audio sync while saying “sync ' + run.taskCode + '.”';
}

async function act(work) {
  if (busy) return;
  busy = true;
  error.hidden = true;
  try {
    await work();
    await refresh();
  } catch (exception) {
    error.textContent = exception.message;
    error.hidden = false;
  } finally {
    busy = false;
  }
}

start.addEventListener('submit', (event) => {
  event.preventDefault();
  void act(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await request('start', { tabId: tab?.id, siteCode: byId('site').value, taskCode: byId('task').value });
  });
});

finish.addEventListener('submit', (event) => {
  event.preventDefault();
  void act(() => request('stop', { label: byId('label').value, outcome: byId('outcome').value }));
});

for (const button of document.querySelectorAll('[data-marker]')) {
  button.addEventListener('click', () => void act(() => request('mark', { marker: button.dataset.marker })));
}

exportButton.addEventListener('click', () => void act(async () => {
  const { traces } = await request('export');
  if (!traces.runs.length) return;
  const href = URL.createObjectURL(new Blob([JSON.stringify(traces)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = 'friction-runs-' + new Date().toISOString().slice(0, 10) + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}));

void act(refresh);
setInterval(() => { if (!busy) void refresh().catch(() => {}); }, 1250);
