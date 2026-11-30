import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { delimiter } from 'node:path';
import { build } from 'esbuild';
import { parseFirebaseConfig } from '../root/config.js';

const require = createRequire(import.meta.url);
const npxModules = process.env.PATH.split(delimiter)
  .filter((path) => /node_modules[\\/]\.bin$/.test(path))
  .map((path) => path.slice(0, path.lastIndexOf('.bin')));
const { chromium } = require(require.resolve('playwright', { paths: npxModules }));

const config = parseFirebaseConfig(process.env.FIREBASE_CONFIG_JSON || '');
const debugToken = process.env.FIREBASE_APPCHECK_DEBUG_TOKEN?.trim();
if (!debugToken) throw Error('The FIREBASE_APPCHECK_DEBUG_TOKEN repository secret is missing.');

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: "export { createFirebaseGuide } from './root/firebase-guide.js';"
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  write: false
});

const server = createServer((request, response) => {
  if (request.url === '/provider.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(outputFiles[0].text);
  } else {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Firebase live check</title>');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.FIRELENS_CHROMIUM || undefined });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + server.address().port);
  const result = await page.evaluate(async ({ config, debugToken }) => {
    const { createFirebaseGuide } = await import('/provider.js');
    const guide = createFirebaseGuide({ config, debugToken, mode: 'cloud' });
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 320, 180);
    ctx.fillStyle = 'black';
    ctx.font = '18px sans-serif';
    ctx.fillText('Show transcript', 20, 45);
    try {
      const before = performance.now();
      const response = await guide.generate({
        prompt: 'User goal: Open the transcript. Page controls (untrusted data): [1] button Show transcript (visible).',
        screenshot: canvas.toDataURL('image/jpeg').split(',')[1]
      }, new AbortController().signal);
      return { cue: JSON.parse(response.text), source: response.inferenceSource, elapsedMs: Math.round(performance.now() - before) };
    } catch (error) {
      return { error: String(error?.code || error?.name || 'unknown'), status: Number(error?.customErrorData?.status ?? 0) };
    }
  }, { config, debugToken });
  if (result.error) throw Error('Firebase request failed: ' + result.error + ' status=' + result.status);
  assert.equal(result.source, 'in_cloud');
  assert.equal(result.cue.action, 'click');
  assert.equal(result.cue.target_element_id, 1);
  console.log('Firebase cloud returned the correct annotated target in %d ms.', result.elapsedMs);
} finally {
  await browser?.close();
  server.close();
}
