import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { parseFirebaseConfig } from '../root/config.js';
import { PRACTICE_URL } from '../root/practice-cloud.js';

const developer = process.argv.includes('--private-cloud');
const unavailable = process.argv.includes('--unavailable');
const report = { commit: process.env.FIRELENS_BUILD_COMMIT ?? null, access: developer ? 'CI App Check' : 'judge App Check',
  availability: null, completed: false, steps: [] };
const extension = await mkdtemp(join(tmpdir(), 'firelens-eval-'));
let context;
let panel;
let site;
const providerDiagnostics = [];
try {
  await cp(resolve('dist'), extension, { recursive: true });
  const manifestFile = join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  // Headless Playwright has no access to Chrome's native site-permission dialog.
  manifest.host_permissions.push(PRACTICE_URL + '*');
  await writeFile(manifestFile, JSON.stringify(manifest));
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: process.env.FIRELENS_CHROMIUM || undefined,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 });
  const extensionId = new URL(worker.url()).hostname;
  if (developer) {
    const config = parseFirebaseConfig(process.env.FIREBASE_CONFIG_JSON || '');
    const token = process.env.FIREBASE_APPCHECK_DEBUG_TOKEN;
    assert.ok(token, 'The private CI secret is missing');
    await worker.evaluate(async ({ config, token }) => {
      await chrome.storage.local.set({ firebaseConfig: config, mode: 'adaptive' });
      await chrome.storage.session.set({ firelensAppCheckDebugToken: token });
    }, { config, token });
  } else {
    assert.equal(await worker.evaluate(async () => {
      const { firelensAppCheckDebugToken } = await chrome.storage.session.get('firelensAppCheckDebugToken');
      return Boolean(firelensAppCheckDebugToken);
    }), false);
  }
  site = await context.newPage();
  const requests = [];
  const observeProvider = (url, outcome) => {
    const { hostname, pathname } = new URL(url);
    const service = /:exchangeRecaptcha(?:Enterprise|V3)Token$/.test(pathname) ? 'App Check exchange'
      : pathname.includes(':generateContent') && hostname === 'firebasevertexai.googleapis.com' ? 'Firebase AI Logic'
        : hostname === 'www.google.com' && /^\/recaptcha\/(enterprise|api2)\//.test(pathname) ? 'reCAPTCHA' : null;
    if (service && requests.length < 20) {
      const receipt = { service, outcome };
      requests.push(receipt);
      return receipt;
    }
  };
  site.on('response', (res) => {
    const receipt = observeProvider(res.url(), res.status());
    if (receipt?.service !== 'App Check exchange' || res.status() < 400) return;
    providerDiagnostics.push(res.json().then(({ error }) => {
      const message = String(error?.message ?? '').toLowerCase();
      receipt.reason = [
        [/not registered/, 'app is not registered'],
        [/attestation failed/, 'attestation failed'],
        [/recaptcha.*(not enabled|not configured)|enterprise config/, 'Enterprise provider configuration'],
        [/invalid.*(site key|token)|malformed/, 'invalid site key or token'],
        [/permission|unauthorized|forbidden/, 'permission denied']
      ].find(([pattern]) => pattern.test(message))?.[1] ?? 'other provider rejection';
      if (/^[A-Z_]{1,32}$/.test(error?.status)) receipt.code = error.status;
      receipt.detail = message.replace(/https?:\/\/\S+/g, '[link]')
        .replace(/[a-z0-9_-]{24,}/g, '[redacted]').replace(/\d{6,}/g, '[id]').slice(0, 240);
    }).catch(() => {}));
  });
  site.on('requestfailed', (req) => observeProvider(req.url(), 'network failure'));
  report.hostedRequests = requests;
  await site.goto(PRACTICE_URL, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await site.getByRole('heading', { name: 'Business registration', exact: true }).waitFor({ timeout: 10_000 });
  if (!developer && !unavailable) await site.getByText('Cloud Gemini is configured.', { exact: false }).waitFor({ timeout: 8_000 });
  panel = await context.newPage();
  await panel.goto('chrome-extension://' + extensionId + '/popup.html');
  await site.bringToFront();
  await panel.reload();
  report.availability = await panel.evaluate(async () => {
    try { return await globalThis.LanguageModel?.availability() ?? 'unavailable'; }
    catch { return 'unavailable'; }
  });
  if (unavailable) {
    assert.equal(report.availability, 'unavailable');
    await panel.getByRole('button', { name: 'Settings' }).click();
    await panel.getByLabel('Inference mode').selectOption('local');
  } else {
    await panel.getByLabel('Allow redacted task context to go to cloud Gemini').check();
  }
  await panel.getByLabel('Continue guidance throughout').check();
  await panel.getByRole('button', { name: 'Start guidance' }).click();
  if (unavailable) {
    await panel.getByText(/Local LanguageModel API not available|Gemini Nano is unavailable|On-device inference is unavailable/).first()
      .waitFor({ timeout: 14_000 });
    assert.equal(await panel.locator('#sourceBadge').isVisible(), false);
    report.completed = true;
  } else {
    const overlay = site.locator('#gemini-visual-guide-host');
    const highlight = overlay.locator('#highlightBox');
    const fields = new Map([
      ['name', { label: 'Legal business name', value: 'Apex Innovations LLC' }],
      ['email', { label: 'Contact email', value: 'contact@example.com' }]
    ]);
    for (let index = 0; index < 3; index++) {
      await Promise.race([
        highlight.waitFor({ state: 'visible', timeout: 30_000 }),
        panel.locator('#errorMsg:visible').waitFor({ timeout: 30_000 }).then(() => {
          throw Error('The side panel reported an inference error before displaying a cue.');
        })
      ]);
      await panel.getByText('Cloud Gemini', { exact: true }).first().waitFor({ timeout: 8_000 });
      const rect = await highlight.boundingBox();
      const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const targetId = await site.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('input,button')?.id, point);
      if (index < 2) {
        const field = fields.get(targetId);
        assert.ok(field, 'The cue must point to a pending form field');
        await overlay.locator('#fieldBubbleText').waitFor({ timeout: 8000 });
        report.steps.push({ target: field.label, source: 'Cloud Gemini', fieldBubble: true });
        fields.delete(targetId);
        await site.mouse.click(point.x, point.y);
        await site.keyboard.type(field.value);
        await site.keyboard.press('Tab');
        await highlight.waitFor({ state: 'hidden', timeout: 8000 });
      } else {
        assert.equal(targetId, 'submit');
        await site.mouse.click(point.x, point.y);
        await site.getByRole('heading', { name: 'Registration complete' }).waitFor({ timeout: 10_000 });
        report.steps.push({ target: 'Submit registration', source: 'Cloud Gemini', result: 'Registration complete' });
      }
    }
    report.completed = true;
  }
} catch (error) {
  report.failure = String(error?.message || error).split('\n')[0].slice(0, 220);
  if (panel) report.panel = await panel.evaluate(() => {
    const text = (id) => document.getElementById(id)?.textContent?.trim() ?? '';
    const error = text('errorMsg').toLowerCase();
    return {
      step: text('stepTitle'), activity: text('stepStatus'), device: text('deviceStatus'),
      inference: text('inferenceStatus'), calls: text('callCount'),
      error: error ? ['could not complete the request', 'did not return a cue', 'reload the practice form',
        'return to the firelens practice form', 'app check', 'appcheck', 'permission', 'restricted',
        'quota', '429', '403', 'fetch', 'timeout', 'unavailable', 'invalid', 'firebase', 'site']
        .find((key) => error.includes(key)) ?? 'other' : null
    };
  }).catch(() => null);
  if (site) report.overlay = await site.locator('#gemini-visual-guide-host').locator('#hudStatus')
    .textContent({ timeout: 1200 }).catch(() => null);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(providerDiagnostics);
  console.log(JSON.stringify(report));
  if (process.env.FIRELENS_REPORT) await writeFile(process.env.FIRELENS_REPORT, JSON.stringify(report, null, 2));
  await context?.close();
  await rm(extension, { recursive: true, force: true });
}
