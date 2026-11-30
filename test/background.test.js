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

test('the YouTube worker gets guidance through the Firebase panel and clears the cue on disconnect', async () => {
  const runtime = { onConnect: chromeEvent(), onMessage: chromeEvent(),
    onInstalled: chromeEvent(), onStartup: chromeEvent(), getURL: (name) => 'chrome-extension://fixture/' + name };
  const tab = { id: 4, windowId: 7, url: 'https://www.youtube.com/watch?v=fixture', active: true };
  const store = {};
  const chrome = {
    runtime,
    storage: { session: {
      async get(name) { return { [name]: store[name] }; },
      async set(entries) { Object.assign(store, entries); },
      async remove(name) { delete store[name]; }
    } },
    sidePanel: { async setPanelBehavior() {} },
    tabs: {
      onRemoved: chromeEvent(), onUpdated: chromeEvent(),
      async get(id) { assert.equal(id, tab.id); return tab; },
      async query() { return [tab]; },
      async captureVisibleTab(id) {
        assert.equal(id, tab.windowId);
        return 'data:image/jpeg;base64,fixture-screenshot';
      },
      async sendMessage(id, message) {
        assert.equal(id, tab.id);
        if (message.type === 'PING') return { ok: true };
        if (message.type === 'COLLECT_CONTEXT') return {
          url: tab.url, revision: 0, documentId: 'doc', landmarks: ['Video'],
          items: [{ id: 5, label: 'Show transcript', role: 'button', position: 'visible', distance: 0 }]
        };
        if (message.type === 'RENDER_GUIDANCE') { rendered.resolve(message); return { ok: true }; }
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
      if (message.type === 'START_RESULT') start.resolve(message);
      if (message.type === 'GENERATE') {
        assert.equal(message.request.screenshot, undefined);
        assert.match(message.request.prompt, /User goal: Open the transcript/);
        this.onMessage.dispatch({ type: 'RESULT', requestId: message.requestId, inferenceSource: 'on_device',
          text: JSON.stringify({ action: 'click', target_element_id: 5, target_label: 'Show transcript' }) });
      }
    }
  };
  const bundle = await build({ entryPoints: ['root/background.js'], bundle: true, write: false, format: 'iife' });
  runInNewContext(bundle.outputFiles[0].text, {
    chrome, crypto, DOMException, AbortController, Date, URL, setTimeout, clearTimeout,
    console: { debug() {} }, fetch: async () => { throw new Error('Use the panel for inference.'); }
  });
  runtime.onConnect.dispatch(port);
  port.onMessage.dispatch({ type: 'START', tabId: tab.id, goal: 'Open the transcript' });
  assert.equal((await start.promise).ok, true);
  const cue = await rendered.promise;
  assert.equal(cue.guidance.target_label, 'Show transcript');
  assert.equal(cue.guidance.target.id, 5);
  assert.equal(cue.documentId, 'doc');
  port.onDisconnect.dispatch();
  await cleared.promise;
  assert.equal(store.session_4, undefined);
});
