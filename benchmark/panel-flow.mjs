import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const [{ outputFiles: [bundle] }, html, css, icon] = await Promise.all([
  build({
    entryPoints: ['root/popup.js'], bundle: true, write: false, format: 'iife',
    plugins: [{
      name: 'controlled-model',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/firebase-guide\.js$/ }, () => ({ path: 'guide', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          contents: 'export const createFirebaseGuide = () => ({ generate: async () => ({ text: "{}" }) });'
        }));
      }
    }]
  }),
  readFile('dist/popup.html', 'utf8'), readFile('dist/popup.css', 'utf8'), readFile('dist/icons/icon48.png')
]);
const browser = await chromium.launch({ executablePath: process.env.FIRELENS_CHROMIUM || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 370, height: 810 }, reducedMotion: 'reduce' });
  const save = async (name) => {
    if (!process.env.FIRELENS_PANEL_SCREENSHOTS) return;
    await mkdir(process.env.FIRELENS_PANEL_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.FIRELENS_PANEL_SCREENSHOTS, name + '.png') });
  };
  await page.addInitScript(() => {
    const tab = { id: 3, url: 'https://form.test/' };
    const noop = { addListener() {} };
    window.sent = [];
    window.emit = () => {};
    const port = {
      postMessage(message) { sent.push(message); },
      onDisconnect: noop,
      onMessage: { addListener(fn) { window.emit = fn; } },
      disconnect() {}
    };
    window.chrome = {
      runtime: {
        connect: () => port,
        async sendMessage(message) {
          return message.type === 'ACTIVATION_STATUS' || message.type === 'PREPARE_TAB'
            ? { ok: true, url: tab.url, scan: 'big', security: {} } : { ok: true };
        }
      },
      permissions: { request: async () => true },
      tabs: { query: async () => [tab], onUpdated: noop, onActivated: noop },
      windows: { getCurrent: async () => ({ id: 4 }) },
      storage: {
        onChanged: noop,
        local: { get: async () => ({ firebaseConfig: { apiKey: 'synthetic', projectId: 'fixture', appId: 'fixture' }, mode: 'adaptive' }), set: async () => {} },
        session: { get: async () => ({ firelensAppCheckDebugToken: 'fixture-debug-token' }), set: async () => {} }
      }
    };
  });
  const resources = {
    '/': [html, 'text/html; charset=utf-8'],
    '/popup.css': [css, 'text/css'],
    '/popup.js': [bundle.text, 'text/javascript'],
    '/icons/icon48.png': [icon, 'image/png']
  };
  await page.route('https://panel.test/**', (route) => {
    const resource = resources[new URL(route.request().url()).pathname];
    return resource ? route.fulfill({ body: resource[0], contentType: resource[1] }) : route.abort();
  });
  await page.goto('https://panel.test/');
  await page.getByText('Page checked locally. Ready for your goal.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Start detector' }).count(), 0);
  await save('ready');
  await page.getByRole('textbox', { name: 'What are you trying to do?' }).fill('Register a new business entity');
  await page.getByRole('switch', { name: 'Continue guidance throughout' }).check();
  await page.getByText('Allow redacted task context to go to cloud Gemini').click();
  await page.getByRole('button', { name: 'Start guidance' }).click();
  await page.waitForFunction(() => sent.some((event) => event.type === 'START' && event.cloudApproved && event.continueGuidance));
  await page.evaluate(() => emit({ type: 'START_RESULT', ok: true }));
  await page.evaluate(() => emit({ type: 'ACTIVITY', scan: 'small', route: 'cloud', calls: 2, scans: { big: 1, small: 2 }, step: 2 }));
  await page.getByText('Still stuck after a Nano cue. Replanning with approved cloud Gemini.', { exact: true }).first().waitFor();
  await page.evaluate(() => emit({ type: 'CUE', source: 'cloud', action: 'click', step: 2, instruction: 'Select Submit form' }));
  await page.getByRole('heading', { name: 'Select Submit form' }).waitFor();
  assert.equal(await page.locator('#sourceBadge').textContent(), 'Cloud Gemini');
  await save('guidance');
  await page.evaluate(() => emit({ type: 'DONE' }));
  await page.getByRole('heading', { name: 'Done!' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Resume guidance' }).isVisible(), false);
  await page.evaluate(() => emit({ type: 'RECOVERY_OFFER' }));
  await save('recovery');
  await page.getByRole('button', { name: 'Resume guidance' }).click();
  await page.waitForFunction(() => sent.some((event) => event.type === 'RESUME_RECOVERY'));
  await page.evaluate(() => emit({ type: 'RESUMED' }));
  await page.getByRole('heading', { name: 'Picking up where you left off' }).waitFor();
  console.log('PASS: panel shows scan, hybrid route, guidance, Done, and opt-in recovery');
} finally {
  await browser.close();
}
