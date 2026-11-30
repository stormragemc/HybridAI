import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { FEATURE_NAMES } from '../src/signals.js';

function fakeDatabase() {
  const records = { runs: new Map(), batches: new Map() };
  let batchId = 0;
  const database = {
    transaction(name) {
      const tx = {};
      const rows = records[name];
      function request(action) {
        const request = {};
        queueMicrotask(() => {
          request.result = structuredClone(action());
          tx.oncomplete();
        });
        return request;
      }
      tx.objectStore = () => ({
        put: (row) => request(() => rows.set(row.id, structuredClone(row))),
        add: (row) => request(() => rows.set(++batchId, structuredClone(row))),
        getAll: () => request(() => [...rows.values()]),
        index: () => ({ getAll: (id) => request(() => [...rows.values()].filter((row) => row.runId === id)) })
      });
      return tx;
    }
  };
  return { open() {
    const request = { result: database };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

test('recorder captures, marks, stops and exports a local run without the browsing URL', async (t) => {
  const extensionUrl = 'chrome-extension://test/';
  const pageUrl = 'https://example.test/private?name=personal';
  const tab = { id: 17, active: true, url: pageUrl };
  const popup = { url: extensionUrl + 'recorder/popup.html' };
  const page = { tab, frameId: 0, url: pageUrl };
  const active = {};
  const badge = [];
  const model = JSON.parse(await readFile(new URL('../model/interaction-friction-v2.json', import.meta.url), 'utf8'));
  const refinement = JSON.parse(await readFile(new URL('../model/interaction-friction-v3.json', import.meta.url), 'utf8'));
  let messageListener;
  let registration;

  const request = (message, sender = popup) =>
    new Promise((resolve) => messageListener(message, sender, resolve));

  t.mock.method(globalThis, 'fetch', async (url) => {
    const files = { 'model/interaction-friction-v2.json': model, 'model/interaction-friction-v3.json': refinement };
    const artifact = files[url.slice(extensionUrl.length)];
    assert.ok(artifact);
    return { ok: true, json: async () => artifact };
  });
  globalThis.indexedDB = fakeDatabase();
  globalThis.chrome = {
    storage: { session: {
      get: async (key) => ({ [key]: structuredClone(active[key]) }),
      set: async (values) => Object.assign(active, structuredClone(values)),
      remove: async (key) => { delete active[key]; }
    } },
    runtime: {
      getURL: (path) => extensionUrl + path,
      onMessage: { addListener: (listener) => { messageListener = listener; } }
    },
    commands: { onCommand: { addListener() {} } },
    tabs: {
      get: async (id) => { assert.equal(id, tab.id); return tab; },
      onUpdated: { addListener() {} },
      onRemoved: { addListener() {} },
      sendMessage: async (id, message) => {
        assert.equal(id, tab.id);
        assert.equal(message.type, 'capture-stop');
        return { step: registration.run.step, samples: [] };
      }
    },
    scripting: { executeScript: async () => {
      registration = await request({ type: 'capture-ready' }, page);
      return [{ result: registration.ok }];
    } },
    action: {
      setBadgeText: async ({ text }) => { badge.push(text); },
      setBadgeBackgroundColor: async () => {}
    }
  };
  t.after(() => { delete globalThis.chrome; delete globalThis.indexedDB; });
  await import('../recorder/background.js');

  const started = await request({ type: 'start', tabId: tab.id, siteCode: 'IRCC', taskCode: 'B01' });
  assert.equal(started.ok, true);
  assert.equal(registration.run.step, 1);
  assert.equal(registration.run.model.trees.length, 450);
  assert.equal(registration.run.model.refinement.format, refinement.format);
  const reading = {
    t: 0, step: 1, features: FEATURE_NAMES.map(() => 0), fast: 0.9, fastKind: 'disabled',
    reaction: 0.5, active: true, pageText: 'sensitive field contents'
  };
  assert.equal((await request({ type: 'capture-batch', id: started.id, step: 1, samples: [reading] },
    { ...page, url: 'https://other.test' })).ok, false);
  assert.equal((await request({ type: 'capture-batch', id: started.id, step: 1, samples: [reading] }, page)).ok, true);
  registration = await request({ type: 'capture-ready' }, { ...page, url: 'https://example.test/documents' });
  assert.equal(registration.run.step, 2);
  registration = await request({ type: 'capture-ready' }, page);
  assert.equal(registration.run.step, 3);
  assert.equal((await request({ type: 'mark', marker: 'audio-sync' })).ok, true);
  assert.equal((await request({ type: 'mark', marker: 'need-help' })).ok, true);
  assert.equal((await request({ type: 'status' })).active.summary.samples, 1);
  assert.equal((await request({ type: 'stop', label: 'no-help', outcome: 'completed' })).ok, false);
  assert.equal((await request({ type: 'stop', label: 'marked', outcome: 'completed' })).ok, true);

  const exported = await request({ type: 'export' });
  const [run] = exported.traces.runs;
  assert.equal(run.status, 'complete');
  assert.equal(run.siteCode, 'IRCC');
  assert.deepEqual(run.markers.map((marker) => marker.type), ['document', 'document', 'document', 'audio-sync', 'need-help']);
  assert.deepEqual(run.markers.slice(0, 3).map((marker) => marker.routeId), [1, 2, 1]);
  assert.equal(run.samples.length, 1);
  assert.equal(run.samples[0].features.length, 43);
  assert.doesNotMatch(JSON.stringify(exported), /https:|private|documents|sensitive field contents|tabId|origin|routeKeys/);
  assert.deepEqual(badge, ['REC', '']);
  assert.equal((await request({ type: 'status' })).saved, 1);
});
