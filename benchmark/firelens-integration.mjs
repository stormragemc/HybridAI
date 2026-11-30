import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const [detector, guidance] = await Promise.all([
  readFile('dist/detector.js', 'utf8'), readFile('dist/content.js', 'utf8')
]);
const browser = await chromium.launch({ executablePath: process.env.FIRELENS_CHROMIUM || undefined });
try {
  const page = await browser.newPage();
  await page.route('https://firelens.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><h1>Firelens integration</h1>
      <button aria-disabled="true">Export report</button>
      <button onclick="document.querySelector('#done').hidden = false">Open delivery</button>
      <h2 id="done" hidden>Delivery opened</h2><div style="height:2400px"></div>`
  }));
  const relay = `
    const panelUrl = 'chrome-extension://firelens/popup.html';
    window.chrome ??= {};
    window.readings = [];
    window.guideEvents = [];
    window.receivers = [];
    Object.defineProperty(chrome, 'runtime', { value: {
      id: 'firelens',
      getURL() { return panelUrl; },
      onConnect: { addListener(fn) { window.connectDetector = fn; } },
      onMessage: { addListener(fn) { receivers.push(fn); } },
      sendMessage(message) { guideEvents.push(message); return Promise.resolve(); }
    } });
    window.detectorPort = {
      name: 'firelens-detector',
      sender: { url: panelUrl },
      postMessage(message) { readings.push(message); },
      onMessage: { addListener(fn) { window.traceCommand = fn; } },
      onDisconnect: { addListener(fn) { window.stopDetector = fn; } }
    };
  `;
  await page.addInitScript({ content: [relay, detector, guidance].join('\n') });
  await page.goto('https://firelens.test/');
  await page.evaluate(() => connectDetector({ ...detectorPort, sender: { url: location.href } }));
  assert.equal(await page.evaluate(() => readings.length), 0);
  await page.evaluate(() => connectDetector(detectorPort));
  await page.waitForFunction(() => readings.some(({ type }) => type === 'READY'));
  await page.evaluate(() => traceCommand({ type: 'SHOW_TRACE' }));

  const blocked = await page.getByRole('button', { name: 'Export report' }).boundingBox();
  const x = blocked.x + blocked.width / 2;
  const y = blocked.y + blocked.height / 2;
  await page.mouse.click(x, y);
  await page.mouse.click(x, y);
  await page.waitForFunction(() => readings.some((reading) => reading.score >= 0.65));
  await page.locator('#trace[data-high] #blocked').getByText('Disabled control').waitFor();

  const send = (message) => page.evaluate((message) =>
    new Promise((resolve) => {
      for (const receive of receivers) receive(message, { id: 'firelens' }, resolve);
    }), message);
  const snapshot = await send({ type: 'COLLECT_CONTEXT' });
  const target = snapshot.items.find(({ label }) => label === 'Open delivery');
  const result = await send({
    type: 'RENDER_GUIDANCE', documentId: snapshot.documentId, revision: snapshot.revision,
    guidance: { action: 'click', target, instruction: 'Open delivery', expected: { kind: 'appears', label: 'Delivery opened' } }
  });
  assert.equal(result.ok, true);
  const overlay = page.locator('#gemini-visual-guide-host');
  assert.equal(await overlay.getAttribute('data-friction-ignore'), '');
  const highlight = overlay.locator('#highlightBox');
  await highlight.waitFor({ state: 'visible' });

  const count = await page.evaluate(() => {
    window.stopDetector();
    return readings.length;
  });
  await page.locator('#trace').waitFor({ state: 'detached' });
  const cue = await highlight.boundingBox();
  await page.mouse.click(cue.x + cue.width / 2, cue.y + cue.height / 2);
  await page.waitForFunction(() => guideEvents.some(({ trigger, verified }) => trigger === 'result' && verified));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => readings.length), count);
  await send({ type: 'CLEAR_OVERLAY' });
  await send({ type: 'FRICTION_MONITOR', mode: 'cue', id: 'nano-cue', duration: 4000 });
  await page.mouse.click(x, y);
  await page.mouse.click(x, y);
  await page.waitForFunction(() => guideEvents.some(({ type, monitorId }) => type === 'FRICTION_SIGNAL' && monitorId === 'nano-cue'));
  await send({ type: 'FRICTION_MONITOR', mode: 'recovery', id: 'done-window', duration: 4000 });
  for (const distance of [250, -150, 210, -140]) {
    await page.mouse.wheel(0, distance);
    await page.waitForTimeout(130);
  }
  await page.waitForFunction(() => guideEvents.some(({ type, monitorId, kind }) =>
    type === 'FRICTION_SIGNAL' && monitorId === 'done-window' && kind === 'searching'));
  await send({ type: 'SHOW_OFFER', kind: 'recovery', id: 'resume-offer' });
  await overlay.getByRole('button', { name: 'Resume guidance' }).click();
  await page.waitForFunction(() => guideEvents.some(({ type, offerId }) => type === 'ACCEPT_OFFER' && offerId === 'resume-offer'));
  console.log('PASS: local friction and post-completion searching emit separate signals');
  console.log('PASS: the local detector and verified guidance run together, with independent controls');
} finally {
  await browser.close();
}
