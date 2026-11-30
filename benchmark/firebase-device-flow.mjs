import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const { outputFiles: [bundle] } = await build({
  entryPoints: ['root/firebase-guide.js'], bundle: true, format: 'esm', write: false
});
const browser = await chromium.launch({ executablePath: process.env.FIRELENS_CHROMIUM || undefined });
try {
  const page = await browser.newPage();
  await page.route('https://firelens.test/**', (route) => route.request().url().endsWith('/guide.js')
    ? route.fulfill({ contentType: 'text/javascript', body: bundle.text })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Firebase device state check</title>' }));
  await page.goto('https://firelens.test/');
  const result = await page.evaluate(async () => {
    const native = { availability: async () => 'downloading', create({ monitor }) {
      const events = new EventTarget();
      monitor(events);
      events.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.25 }));
      return new Promise(() => {});
    } };
    Object.defineProperty(globalThis, 'LanguageModel', { value: native, configurable: true });
    const { createFirebaseGuide } = await import('/guide.js');
    const progress = [];
    let cloudCalls = 0;
    const guide = createFirebaseGuide({ mode: 'adaptive', onDeviceProgress: (p) => progress.push(p),
      cloudGenerate: async () => { cloudCalls++; return { text: '{}', inferenceSource: 'in_cloud' }; } });
    const cloud = await guide.generate({ prompt: 'User goal: Practice' }, AbortSignal.timeout(500));
    const strict = await guide.generate({ prompt: 'User goal: Practice', localOnly: true }, AbortSignal.timeout(100))
      .then(() => null, (err) => err.name);
    return { progress, cloud: cloud.inferenceSource, cloudCalls, strict };
  });
  assert.deepEqual(result, { progress: [0.25], cloud: 'in_cloud', cloudCalls: 1, strict: 'TimeoutError' });
  console.log('PASS: simulated Nano download emits progress, allows approved cloud, and stops a cancelled device-only request');
} finally {
  await browser.close();
}
