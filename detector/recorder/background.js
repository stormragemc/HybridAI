import { loadRefinedModel } from '../src/load-model.js';
import { FEATURE_NAMES } from '../src/signals.js';
import { INTERACTION_VERSION } from '../src/interaction.js';
import { MODEL_ID, PAGE_RESPONSE_VERSION, POLICY, SAMPLE_INTERVAL_MS, sanitizeSamples, summarize, TRACE_FORMAT } from './metrics.js';
import { allRuns, getSamples, saveBatch, saveRun } from './store.js';

const MAX_RUN_MS = 6 * 60_000;
const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,27}$/;
const MARKERS = ['need-help', 'recovered', 'audio-sync'];
const LABELS = ['no-help', 'marked', 'unreviewed'];
const OUTCOMES = ['completed', 'stopped'];
const POPUP = chrome.runtime.getURL('recorder/popup.html');
let queue = Promise.resolve();
let modelRequest;

function serialize(action) {
  const result = queue.then(action);
  queue = result.catch(() => {});
  return result;
}

function originOf(url) {
  try {
    const page = new URL(url);
    return ['http:', 'https:'].includes(page.protocol) ? page.origin : null;
  } catch {
    return null;
  }
}

function elapsed(run) {
  return Math.min(MAX_RUN_MS, Math.max(0, Date.now() - run.startedAt));
}

async function activeRun() {
  return (await chrome.storage.session.get('activeRun')).activeRun;
}

async function setActive(run) {
  await chrome.storage.session.set({ activeRun: run });
}

function localModel() {
  modelRequest ??= loadRefinedModel(
    chrome.runtime.getURL('model/interaction-friction-v2.json'),
    chrome.runtime.getURL('model/interaction-friction-v3.json')
  )
    .catch((error) => {
      modelRequest = undefined;
      throw error;
    });
  return modelRequest;
}

async function inject(tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId }, files: ['recorder/bootstrap.js'] });
  if (results[0]?.result !== true) throw new Error('Chrome could not start recording on this page.');
}

function forExport(run, samples) {
  const { origin, tabId, step, routeKeys, ...record } = run;
  void origin;
  void tabId;
  void step;
  void routeKeys;
  if (record.status === 'recording') {
    record.status = 'interrupted';
    record.elapsedMs = Math.max(0, samples.at(-1)?.t ?? 0, record.markers.at(-1)?.t ?? 0);
  }
  return { ...record, model: record.model ?? 'synthetic-gbdt-v1', samples };
}

async function finalize(run, { status, label = 'unreviewed', outcome = null, reason = null }) {
  const active = await activeRun();
  if (active?.id !== run.id) return;
  await saveRun({ ...active, status, label, outcome, reason, elapsedMs: elapsed(active) });
  await chrome.storage.session.remove('activeRun');
  await chrome.action.setBadgeText({ tabId: run.tabId, text: '' }).catch(() => {});
}

async function connect(run) {
  try {
    await inject(run.tabId);
  } catch (error) {
    await serialize(() => finalize(run, { status: 'interrupted', reason: 'capture-unavailable' }));
    throw error;
  }
}

async function begin(message) {
  const run = await serialize(async () => {
    if (await activeRun()) throw new Error('Finish the current run first.');
    if (typeof message.siteCode !== 'string' || typeof message.taskCode !== 'string'
      || !CODE.test(message.siteCode) || !CODE.test(message.taskCode) || !Number.isInteger(message.tabId)) {
      throw new Error('Use a short site code and task code, such as IKEA and A01.');
    }
    const tab = await chrome.tabs.get(message.tabId);
    const origin = originOf(tab.url);
    if (!tab.active || !origin) throw new Error('Open a regular website tab first.');
    await localModel();
    const record = {
      id: crypto.randomUUID(),
      siteCode: message.siteCode,
      taskCode: message.taskCode,
      startedAt: Date.now(),
      tabId: tab.id,
      origin,
      status: 'recording',
      model: MODEL_ID,
      step: 0,
      markers: []
    };
    await saveRun(record);
    await setActive(record);
    await chrome.action.setBadgeBackgroundColor({ color: '#b52a42', tabId: record.tabId });
    await chrome.action.setBadgeText({ text: 'REC', tabId: record.tabId });
    return record;
  });
  await connect(run);
  return { id: run.id };
}

async function captureReady(sender) {
  const run = await activeRun();
  if (!run || sender.tab?.id !== run.tabId || sender.frameId !== 0 || originOf(sender.url) !== run.origin) {
    throw new Error('This document is outside the active run.');
  }
  if (elapsed(run) === MAX_RUN_MS) throw new Error('Run time limit reached.');
  const page = new URL(sender.url);
  const key = new TextEncoder().encode(run.id + ' ' + page.pathname + page.hash.split('?')[0]);
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', key))].join('.');
  run.routeKeys ??= [];
  if (!run.routeKeys.includes(digest)) run.routeKeys.push(digest);
  run.step++;
  run.markers.push({ type: 'document', t: elapsed(run), step: run.step, routeId: run.routeKeys.indexOf(digest) + 1 });
  await saveRun(run);
  await setActive(run);
  return { run: { id: run.id, startedAt: run.startedAt, step: run.step, model: await localModel(), maxRunMs: MAX_RUN_MS,
    documentVisits: run.markers.filter((marker) => marker.type === 'document' && Number.isInteger(marker.routeId)) } };
}

async function captureBatch(message, sender) {
  const run = await activeRun();
  if (!run || run.id !== message.id || sender.tab?.id !== run.tabId || sender.frameId !== 0
    || originOf(sender.url) !== run.origin || !Number.isInteger(message.step)
    || message.step < 1 || message.step > run.step) throw new Error('Run is no longer collecting from this page.');
  await storeSamples(run, message.samples, message.step);
  if (elapsed(run) === MAX_RUN_MS) await finalize(run, { status: 'interrupted', reason: 'time-limit' });
  return {};
}

async function storeSamples(run, raw, step) {
  if (!Number.isInteger(step) || step < 1 || step > run.step) return;
  const samples = sanitizeSamples(raw, step, FEATURE_NAMES.length, Math.min(MAX_RUN_MS, elapsed(run) + 1000));
  if (samples.length) await saveBatch(run.id, samples);
}

async function mark(type, tabId) {
  const run = await activeRun();
  if (!run || !MARKERS.includes(type) || (tabId !== undefined && tabId !== run.tabId)) {
    throw new Error('There is no matching active run to mark.');
  }
  const lastLabel = run.markers.findLast((marker) => marker.type === 'need-help' || marker.type === 'recovered');
  if (type === 'need-help' && lastLabel?.type === type) return {};
  if (type === 'recovered' && lastLabel?.type !== 'need-help') throw new Error('Mark a moment you needed help first.');
  run.markers.push({ type, t: elapsed(run) });
  await saveRun(run);
  await setActive(run);
  return {};
}

async function stop(message) {
  if (!LABELS.includes(message.label) || !OUTCOMES.includes(message.outcome)) {
    throw new Error('Select an outcome and whether you needed help.');
  }
  const target = await serialize(async () => {
    const run = await activeRun();
    if (!run) throw new Error('There is no active run.');
    const hasHelp = run.markers.some((marker) => marker.type === 'need-help');
    if ((message.label === 'marked' && !hasHelp) || (message.label === 'no-help' && hasHelp)) {
      throw new Error('The label conflicts with your markers. You can select Review with audio instead.');
    }
    return run;
  });
  const reply = await chrome.tabs.sendMessage(target.tabId, { type: 'capture-stop', id: target.id }, { frameId: 0 }).catch(() => null);
  await serialize(async () => {
    const run = await activeRun();
    if (run?.id !== target.id) throw new Error('The run ended before it could be labeled.');
    if (reply) await storeSamples(run, reply.samples, reply.step);
    await finalize(run, {
      status: reply ? 'complete' : 'interrupted',
      label: message.label,
      outcome: message.outcome,
      reason: reply ? null : 'capture-unavailable'
    });
  });
  return {};
}

async function getStatus() {
  let active = await activeRun();
  if (active && elapsed(active) === MAX_RUN_MS) {
    await finalize(active, { status: 'interrupted', reason: 'time-limit' });
    active = null;
  }
  const all = await allRuns();
  if (!active) {
    return {
      active: null,
      saved: all.length,
      lastSaved: all.sort((a, b) => b.startedAt - a.startedAt)[0]?.taskCode ?? null
    };
  }
  const samples = await getSamples(active.id);
  const report = summarize({ ...active, samples, elapsedMs: elapsed(active) });
  return {
    active: {
      id: active.id, siteCode: active.siteCode, taskCode: active.taskCode,
      elapsedMs: elapsed(active), markers: active.markers, summary: {
        samples: report.sampleCount,
        activeSamples: report.activeSamples,
        ruleCandidates: report.rules.candidates,
        modelCandidates: report.model.candidates
      }
    },
    saved: all.filter((run) => run.id !== active.id).length
  };
}

async function exportRuns() {
  const active = await activeRun();
  const runs = [];
  for (const run of await allRuns()) {
    if (run.id === active?.id) continue;
    runs.push(forExport(run, await getSamples(run.id)));
  }
  runs.sort((a, b) => a.startedAt - b.startedAt);
  return {
    traces: {
      format: TRACE_FORMAT, model: MODEL_ID, featureNames: FEATURE_NAMES,
      sampleIntervalMs: SAMPLE_INTERVAL_MS, pageResponseVersion: PAGE_RESPONSE_VERSION,
      interactionVersion: INTERACTION_VERSION, policy: POLICY, runs
    }
  };
}

function handle(message, sender) {
  if (message.type === 'capture-ready') return serialize(() => captureReady(sender));
  if (message.type === 'capture-batch') return serialize(() => captureBatch(message, sender));
  if (sender.url !== POPUP) throw new Error('Open the recorder popup for this action.');
  if (message.type === 'start') return begin(message);
  if (message.type === 'stop') return stop(message);
  if (message.type === 'mark') return serialize(() => mark(message.marker));
  if (message.type === 'status') return serialize(getStatus);
  if (message.type === 'export') return serialize(exportRuns);
  throw new Error('Unknown recorder action.');
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  Promise.resolve()
    .then(() => handle(message ?? {}, sender))
    .then((data) => respond({ ok: true, ...data }), (error) => respond({ ok: false, error: error.message }));
  return true;
});

chrome.commands.onCommand.addListener((command, tab) => {
  void (async () => {
    const selected = tab ?? (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (selected?.id !== undefined) await serialize(() => mark(command, selected.id));
  })().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void serialize(async () => {
    const run = await activeRun();
    if (run?.tabId === tabId) await finalize(run, { status: 'interrupted', reason: 'tab-closed' });
  }).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== 'complete') return;
  void serialize(async () => {
    const run = await activeRun();
    if (!run || run.tabId !== tabId) return null;
    if (tab.url && originOf(tab.url) !== run.origin) {
      await finalize(run, { status: 'interrupted', reason: 'left-starting-origin' });
      return null;
    }
    return run;
  }).then((run) => run && connect(run)).catch(() => {});
});
