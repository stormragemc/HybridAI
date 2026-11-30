import assert from 'node:assert/strict';
import { build } from 'esbuild';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function chromeEvent() {
  const listeners = [];
  return {
    addListener(listener) { listeners.push(listener); },
    dispatch(...args) { for (const listener of listeners) listener(...args); }
  };
}

for (const allowVisual of [false, true]) {
test(allowVisual ? 'friction routes a visual retry to device-only inference' : 'friction escalates to approved cloud and Done can resume', { timeout: 6000 }, async () => {
  const runtime = { onConnect: chromeEvent(), onMessage: chromeEvent(),
    onInstalled: chromeEvent(), onStartup: chromeEvent(), getURL: (name) => 'chrome-extension://fixture/' + name };
  const tab = { id: 4, windowId: 7, url: 'https://www.youtube.com/watch?v=fixture', active: true };
  const store = {};
  const activation = Promise.withResolvers();
  let scans = 0;
  let providerCalls = 0;
  let renders = 0;
  let blocked = [];
  let documentId = 'doc';
  let sensitive = false;
  const navigated = Promise.withResolvers();
  let monitor;
  let captures = 0;
  const escalated = Promise.withResolvers();
  const offered = Promise.withResolvers();
  const resumed = Promise.withResolvers();
  const completed = Promise.withResolvers();
  const messages = [];
  const chrome = {
    runtime,
    storage: { onChanged: chromeEvent(), local: { async get() { return { firelensBlockedSites: blocked }; } }, session: {
      async get(name) { return { [name]: store[name] }; },
      async set(entries) { Object.assign(store, entries); },
      async remove(name) { delete store[name]; }
    } },
    sidePanel: { async setPanelBehavior() {}, async open() {} },
    action: { onClicked: chromeEvent() },
    permissions: { onRemoved: chromeEvent() },
    tabs: {
      onRemoved: chromeEvent(), onUpdated: chromeEvent(),
      async get(id) { assert.equal(id, tab.id); return tab; },
      async query() { return [tab]; },
      async captureVisibleTab(id) {
        assert.equal(id, tab.windowId);
        captures++;
        return 'data:image/jpeg;base64,fixture-screenshot';
      },
      async sendMessage(id, message) {
        assert.equal(id, tab.id);
        if (message.type === 'PING') return { ok: true };
        if (message.type === 'ACTIVATE_SCAN') {
          scans++;
          activation.resolve();
          return { url: tab.url, scan: 'big', security: { sensitive } };
        }
        if (message.type === 'FRICTION_MONITOR') {
          if (message.mode !== 'stop') monitor = message;
          return { ok: true };
        }
        if (message.type === 'PREPARE_VISUAL') return { ok: true };
        if (message.type === 'SHOW_OFFER' && message.kind === 'recovery') offered.resolve(message);
        if (message.type === 'CHECK_SCAN') return { ok: true, security: { sensitive } };
        if (message.type === 'COLLECT_CONTEXT') return {
          security: { sensitive }, url: tab.url, revision: 0, documentId, landmarks: ['Video'],
          items: [{ id: 5, label: 'Show transcript', role: 'button', position: 'visible', distance: 0 }]
        };
        if (message.type === 'RENDER_GUIDANCE') { renders++; rendered.resolve(message); if (documentId === 'doc2') navigated.resolve(message);
          if (renders === 3) escalated.resolve(message);
          if (renders === 5) resumed.resolve(message);
          return { ok: true }; }
        if (message.type === 'CLEAR_OVERLAY') cleared.resolve();
      }
    }
  };
  const start = Promise.withResolvers();
  const rendered = Promise.withResolvers();
  const cleared = Promise.withResolvers();
  const port = {
    name: 'firelens-inference', sender: { url: runtime.getURL('popup.html') },
    onMessage: chromeEvent(), onDisconnect: chromeEvent(),
    postMessage(message) {
      messages.push(message);
      if (message.type === 'DONE') completed.resolve();
      if (message.type === 'START_RESULT') start.resolve(message);
      if (message.type === 'GENERATE') {
        providerCalls++;
        const escalation = providerCalls === 2;
        assert.equal(message.request.localOnly, sensitive || (escalation && allowVisual));
        assert.equal(message.request.forceCloud, escalation && !allowVisual);
        assert.equal(message.request.screenshot, escalation && allowVisual ? 'fixture-screenshot' : undefined);
        assert.match(message.request.prompt, /User goal: Open the transcript/);
        this.onMessage.dispatch({ type: 'RESULT', requestId: message.requestId, inferenceSource: message.request.forceCloud ? 'in_cloud' : 'on_device',
          text: JSON.stringify({ action: 'click', target_element_id: 5, target_label: 'Show transcript' }) });
      }
    }
  };
  const bundle = await build({ entryPoints: ['root/background.js'], bundle: true, write: false, format: 'iife' });
  runInNewContext(bundle.outputFiles[0].text, {
    chrome, crypto, DOMException, AbortController, Date, URL, setTimeout, clearTimeout,
    console: { debug() {} }, fetch: async () => { throw new Error('Use the panel for inference.'); }
  });
  chrome.action.onClicked.dispatch(tab);
  await activation.promise;
  assert.equal(providerCalls, 0);
  assert.equal(scans, 1);
  runtime.onConnect.dispatch(port);
  port.onMessage.dispatch({ type: 'START', tabId: tab.id, goal: 'Open the transcript', mode: 'adaptive', cloudApproved: true, continueGuidance: true, allowVisual });
  assert.equal((await start.promise).ok, true);
  const cue = await rendered.promise;
  assert.equal(cue.guidance.target_label, 'Show transcript');
  assert.equal(cue.guidance.target.id, 5);
  assert.equal(cue.documentId, 'doc');
  assert.equal(scans, 1);
  for (let count = 0; count < 3; count++) runtime.onMessage.dispatch({
    type: 'REQUEST_ANALYSIS', trigger: 'settled'
  }, { tab, url: tab.url, frameId: 0 });
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(providerCalls, 1);
  assert.equal(renders, 2); // The already grounded cue was reused.
  assert.equal(monitor.mode, 'cue');
  const afterCue = { type: 'FRICTION_SIGNAL', monitorId: monitor.id, kind: 'friction' };
  runtime.onMessage.dispatch(afterCue, { tab, url: tab.url, frameId: 0 });
  const strongerCue = await escalated.promise;
  assert.equal(strongerCue.documentId, 'doc');
  assert.equal(providerCalls, 2);
  assert.equal(captures, allowVisual ? 1 : 0);
  runtime.onMessage.dispatch(afterCue, { tab, url: tab.url, frameId: 0 });
  documentId = 'doc2';
  sensitive = true;
  tab.url = 'https://www.youtube.com/form';
  chrome.tabs.onUpdated.dispatch(tab.id, { url: tab.url, status: 'loading' }, tab);
  chrome.tabs.onUpdated.dispatch(tab.id, { status: 'complete' }, tab);
  const next = await navigated.promise;
  assert.equal(next.documentId, 'doc2');
  assert.equal(providerCalls, 3); // Replan for new document, with local-only inference.
  assert.equal(scans, 2);
  await new Promise((resolve) => setTimeout(resolve, 30));
  runtime.onMessage.dispatch({ type: 'GUIDANCE_DONE' }, { tab, url: tab.url, frameId: 0 });
  await completed.promise;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(monitor.mode, 'recovery');
  runtime.onMessage.dispatch({ type: 'FRICTION_SIGNAL', monitorId: monitor.id, kind: 'searching' },
    { tab, url: tab.url, frameId: 0 });
  const offer = await offered.promise;
  assert.ok(offer.id);
  assert.equal(providerCalls, 3);
  assert.equal(messages.filter(({ type }) => type === 'RECOVERY_OFFER').length, 1);
  assert.equal(messages.filter(({ type }) => type === 'DONE').length, 1);
  port.onMessage.dispatch({ type: 'RESUME_RECOVERY' });
  await resumed.promise;
  assert.equal(providerCalls, 4);
  assert.equal(scans, 2);
  blocked = ['youtube.com'];
  chrome.storage.onChanged.dispatch({ firelensBlockedSites: { newValue: blocked } }, 'local');
  await cleared.promise;
  const blockedReply = await new Promise((resolve) => runtime.onMessage.dispatch({
    type: 'PREPARE_TAB', tabId: tab.id
  }, { url: runtime.getURL('popup.html') }, resolve));
  assert.equal(blockedReply.ok, false);
  assert.equal(scans, 2);
  port.onDisconnect.dispatch();
  await cleared.promise;
  assert.equal(store.session_4, undefined);
});
}
