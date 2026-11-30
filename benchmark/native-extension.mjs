import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const extension = await mkdtemp(resolve(tmpdir(), 'firelens-fixture-'));
await cp(resolve('dist'), extension, { recursive: true });
const manifestFile = resolve(extension, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
assert.ok(!manifest.content_scripts && !manifest.host_permissions.includes('https://www.youtube.com/*'));
// Give only the isolated fixture build access. Playwright cannot click a native host-permission prompt.
manifest.host_permissions.push('https://www.youtube.com/*');
await writeFile(manifestFile, JSON.stringify(manifest));
const fixture = 'https://www.youtube.com/firelens-extension-fixture';
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  executablePath: process.env.FIRELENS_CHROMIUM || undefined,
  args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 });
  const extensionId = new URL(worker.url()).hostname;
  const panel = await context.newPage();
  await panel.goto('chrome-extension://' + extensionId + '/popup.html');
  await context.route(fixture, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><button disabled>Export report</button>'
  }));
  const site = await context.newPage();
  await site.goto(fixture);
  await site.bringToFront();
  await panel.reload();
  await panel.getByRole('button', { name: 'Start guidance' }).waitFor();
  const prepared = await panel.evaluate(async (fixture) => {
    const [tab] = await chrome.tabs.query({ url: fixture });
    return chrome.runtime.sendMessage({ type: 'PREPARE_TAB', tabId: tab.id });
  }, fixture);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.scan, 'big');
  assert.ok(prepared.count > 0);
  assert.equal(prepared.items, undefined);
  assert.equal(await site.locator('#gemini-visual-guide-host').count(), 0);
  const offerEnabled = await panel.evaluate(async (fixture) => {
    const [tab] = await chrome.tabs.query({ url: fixture });
    return chrome.runtime.sendMessage({ type: 'SET_HELP_OFFER', tabId: tab.id, enabled: true });
  }, fixture);
  assert.equal(offerEnabled.ok, true);
  await panel.evaluate(async (fixture) => {
    const [tab] = await chrome.tabs.query({ url: fixture });
    const [document] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['detector.js'] });
    window.readings = [];
    window.detectorPort = chrome.tabs.connect(tab.id, { name: 'firelens-detector', documentId: document.documentId });
    window.detectorPort.onMessage.addListener((reading) => window.readings.push(reading));
    window.detectorPort.onDisconnect.addListener(() => { window.detectorDisconnected = true; });
  }, fixture);
  await panel.waitForFunction(() => window.readings.some(({ type }) => type === 'READY'), null, { timeout: 5_000 });
  const rect = await site.getByRole('button', { name: 'Export report' }).boundingBox();
  await site.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await site.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await panel.waitForFunction(() => window.readings.some(({ score }) => score >= 0.65), null, { timeout: 5_000 });
  await site.getByRole('region', { name: 'Need help?' }).waitFor({ state: 'visible', timeout: 5_000 });
  console.log('PASS: two attempts on a disabled button show the opted-in Need help? offer');
  await site.getByRole('button', { name: 'Show me' }).click();
  await site.getByRole('region', { name: 'Continue in Firelens' }).getByText(/then .*Start guidance/).waitFor({ timeout: 5_000 });
  await panel.getByText('Tell Firelens your goal, then select Start guidance.').waitFor({ timeout: 5_000 });
  console.log('PASS: Show me provides a visible handoff to the already-open extension panel');
  await site.reload();
  await panel.waitForFunction(() => window.detectorDisconnected, null, { timeout: 5_000 });
  assert.equal(await site.evaluate(() => location.href), fixture);
  console.log('PASS: Chrome loaded the unpacked build and the detector port tracked the correct document');
} finally {
  await context.close();
  await rm(extension, { recursive: true, force: true });
}
