import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const extension = resolve('dist');
const fixture = 'https://www.youtube.com/firelens-extension-fixture';
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 });
  const extensionId = new URL(worker.url()).hostname;
  const panel = await context.newPage();
  await panel.goto('chrome-extension://' + extensionId + '/popup.html');
  await context.route(fixture, (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><button aria-disabled="true">Export report</button>'
  }));
  const site = await context.newPage();
  await site.goto(fixture);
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
  await site.reload();
  await panel.waitForFunction(() => window.detectorDisconnected, null, { timeout: 5_000 });
  assert.equal(await site.evaluate(() => location.href), fixture);
  console.log('PASS: Chrome loaded the unpacked build and the detector port tracked the correct document');
} finally {
  await context.close();
}
