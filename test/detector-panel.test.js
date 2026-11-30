import assert from 'node:assert/strict';
import test from 'node:test';
import { installDetectorPanel } from '../root/detector-panel.js';

test('the side panel starts the local detector in the injected document and stops it on tab switch', async () => {
  const button = { addEventListener(_name, listener) { this.click = listener; } };
  const status = {};
  const reading = {};
  let disconnects = 0;
  const port = {
    onMessage: { addListener(listener) { this.receive = listener; } },
    onDisconnect: { addListener(listener) { this.receive = listener; } },
    disconnect() { disconnects++; }
  };

  const previousChrome = globalThis.chrome;
  globalThis.chrome = {
    permissions: { request: async ({ origins }) => {
      assert.deepEqual(origins, ['https://example.com/*']);
      return true;
    } },
    scripting: { executeScript: async ({ target, files }) => {
      assert.deepEqual(target, { tabId: 1 });
      assert.deepEqual(files, ['detector.js']);
      return [{ documentId: 'test-document' }];
    } },
    tabs: {
      get: async () => ({ active: true, url: 'https://example.com/' }),
      connect(id, options) {
        assert.deepEqual([id, options], [1, { name: 'firelens-detector', documentId: 'test-document' }]);
        return port;
      }
    }
  };

  try {
    const setTab = installDetectorPanel({ button, status, reading });
    setTab({ id: 1, origin: 'https://example.com' });
    await button.click();
    port.onMessage.receive({ type: 'READY' });
    port.onMessage.receive({ type: 'READING', score: 0.85 });
    assert.equal(button.textContent, 'Stop detector');
    assert.equal(reading.textContent, 'Friction score 0.85');
    setTab({ id: 2, origin: 'https://example.com' });
    assert.equal(disconnects, 1);
    port.onMessage.receive({ type: 'READING', score: 0.95 });
    assert.equal(reading.textContent, '');
    assert.equal(status.textContent, 'Detector is off.');
  } finally {
    globalThis.chrome = previousChrome;
  }
});
