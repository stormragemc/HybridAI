import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { delimiter } from 'node:path';
import { rankContext } from '../root/guidance-core.js';

const require = createRequire(import.meta.url);
const npxModules = process.env.PATH.split(delimiter).filter((entry) => /node_modules[\\/]\.bin$/.test(entry))
  .map((entry) => entry.slice(0, entry.lastIndexOf('.bin')));
const { chromium } = require(require.resolve('playwright', { paths: [...npxModules, process.cwd()] }));
const html = `<!doctype html><html lang="en"><body style="margin:25px;font:16px system-ui">
<section><h1>Test guidance</h1>
<button id="wrong">Open billing</button>
<button id="right" onclick="document.getElementById('result').hidden = false">Open delivery</button>
<button id="dialog" onclick="document.getElementById('address').hidden = false">Add delivery address</button>
<section id="address" role="dialog" aria-labelledby="address-title" hidden><h2 id="address-title">Add delivery address</h2></section>
<input aria-label="Passport number" value="private-test-value">
<h2 id="result" hidden>Delivery opened</h2>
</section></body></html>`;
const server = createServer((request, response) => response.writeHead(200, {
  'Content-Type': 'text/html',
  'Content-Security-Policy': "require-trusted-types-for 'script'; trusted-types 'none'"
}).end(html));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.FIRELENS_CHROMIUM || undefined });
  const page = await browser.newPage();
  await page.addInitScript({ content: `
    window.events = [];
    window.chrome ??= {};
    Object.defineProperty(chrome, 'runtime', {value: {
      onMessage: {addListener(receive) { window.receiver = receive; }},
      sendMessage(message) { events.push(message); return Promise.resolve(); }
    }});
  ` + await readFile('dist/content.js', 'utf8') });
  await page.goto('http://127.0.0.1:' + server.address().port);
  const send = (msg) => page.evaluate((msg) => new Promise((resolve) => window.receiver(msg, {}, resolve)), msg);
  const capture = () => send({ type: 'COLLECT_CONTEXT' });
  const respond = (context, guidance) => send({ ...context, type: 'RENDER_GUIDANCE', guidance });
  const overlay = page.locator('#gemini-visual-guide-host');
  const highlight = overlay.locator('#highlightBox');
  const snapshot = await capture();
  assert.ok(!JSON.stringify(snapshot).includes('private-test-value'));
  console.log('PASS: context captures field labels without field values');
  console.log('PASS: overlay works with a strict Trusted Types policy');

  const wrong = snapshot.items.find((item) => item.label === 'Open billing');
  await respond(snapshot, { action: 'click', instruction: 'Open billing', target: wrong,
    expected: { kind: 'none', label: '' } });
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 240, height: viewport.height });
  await overlay.locator('#hud').evaluate((hud) => {
    const buttons = [...hud.querySelectorAll('button:not([hidden])')];
    for (const [index, button] of buttons.entries()) {
      const rect = button.getBoundingClientRect();
      if (rect.right > innerWidth || rect.left < 0 || button.scrollWidth > button.clientWidth) {
        throw Error(button.textContent + ' exceeds its available space');
      }
      for (const prior of buttons.slice(0, index)) {
        const other = prior.getBoundingClientRect();
        if (rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top) {
          throw Error(button.textContent + ' overlaps ' + prior.textContent);
        }
      }
    }
  });
  await overlay.locator('#wrongBtn').click();
  await page.setViewportSize(viewport);
  const rejection = await page.evaluate(() => window.events.at(-1));
  assert.equal(rejection.trigger, 'wrong-target');
  assert.ok(!rankContext(snapshot, 'open delivery', [rejection.rejected]).some(({ id }) => id === wrong.id));
  assert.equal((await respond(snapshot, { action: 'click', target: wrong })).ok, false);
  console.log('PASS: Wrong target excludes the rejected choice and invalidates the pending reply');

  const second = await capture();
  const right = second.items.find((item) => item.label === 'Open delivery');
  await respond(second, { action: 'click', instruction: 'Open delivery', target: right,
    expected: { kind: 'appears', label: 'Delivery opened' } });
  const before = await highlight.boundingBox();
  await page.locator('#right').evaluate((node) => {
    const replacement = node.cloneNode(true);
    replacement.style.marginLeft = '140px';
    node.replaceWith(replacement);
  });
  await page.waitForFunction((oldX) => {
    const rect = document.querySelector('#gemini-visual-guide-host').shadowRoot
      .getElementById('highlightBox').getBoundingClientRect();
    return rect.width > 0 && rect.left > oldX + 90;
  }, before.x);
  await page.locator('#right').evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const blocker = document.createElement('div');
    blocker.id = 'blocker';
    blocker.style = 'position:fixed;z-index:999;left:' + rect.left + 'px;top:' + rect.top
      + 'px;width:' + rect.width + 'px;height:' + rect.height + 'px;background:white';
    document.body.append(blocker);
  });
  await highlight.waitFor({ state:'hidden' });
  await page.locator('#blocker').evaluate((node) => node.remove());
  await highlight.waitFor({ state:'visible' });
  console.log('PASS: live anchor follows a replaced control and hides when the control is covered');

  await page.locator('#right').click();
  await page.waitForFunction(() => window.events.some((event) => event.trigger === 'result' && event.verified));
  const end = await capture();
  await respond(end, { action: 'done', expected: { label: 'Unrelated completion marker' } });
  assert.equal(await overlay.locator('#doneBadge').isVisible(), false);
  assert.equal(await overlay.locator('#confirmBtn').isVisible(), true);
  await respond(end, { action: 'done', expected: { label: 'Delivery opened' } });
  assert.equal(await overlay.locator('#doneBadge').isVisible(), true);
  console.log('PASS: verified click advances and Done needs visible evidence or user confirmation');

  await send({ type: 'SHOW_LOADING' });
  const afterDone = await capture();
  const dialog = afterDone.items.find((item) => item.label === 'Add delivery address');
  await respond(afterDone, { action: 'click', instruction: 'Add delivery address', target: dialog,
    expected: { kind: 'expanded', label: '' } });
  await page.locator('#dialog').click();
  await page.waitForFunction(() => window.events.some((event) => event.trigger === 'result'
    && event.verified && event.feedback.includes('The dialog "Add delivery address" opened.')));
  console.log('PASS: a named dialog verifies progress when the predicted expanded state was wrong');

  const field = page.getByRole('textbox', { name: 'Passport number' });
  await field.evaluate((node) => {
    document.body.style.minHeight = '2000px';
    document.querySelector('section').style.paddingTop = '250px';
    const header = document.createElement('header');
    header.style = 'position:fixed;inset:0 0 auto;height:65px;background:white;z-index:999';
    document.body.append(header);
    window.scrollTo(0, node.getBoundingClientRect().top - 22);
  });
  const underHeader = await capture();
  const fieldTarget = underHeader.items.find((item) => item.label === 'Passport number');
  await respond(underHeader, { action: 'click', instruction: 'Focus the field', target: fieldTarget,
    expected: { kind: 'appears', label: 'A new form' } });
  assert.equal(await highlight.isVisible(), false);
  assert.match(await overlay.locator('#scrollTag').textContent(), /^Scroll up/);
  await page.evaluate(() => window.scrollBy(0, -100));
  await highlight.waitFor({ state: 'visible' });
  await field.click();
  await page.waitForFunction(() => window.events.some((event) => event.trigger === 'result'
    && event.verified && event.feedback.includes('field received focus')));
  console.log('PASS: a fixed header gets a scroll cue and focusing the uncovered field verifies progress');

  const editable = await capture();
  await respond(editable, { action: 'click', instruction: 'Use the Passport number field', target: fieldTarget,
    fieldHelp: 'Use the number printed on your passport.', expected: { kind: 'none', label: '' } });
  const bubble = overlay.locator('#fieldBubble');
  await bubble.getByText('Use the number printed on your passport.').waitFor();
  const [anchor, bubbleRect] = await Promise.all([field.boundingBox(), bubble.boundingBox()]);
  assert.ok(bubbleRect.y + bubbleRect.height < anchor.y || bubbleRect.y > anchor.y + anchor.height);
  await field.click();
  assert.equal(await bubble.isVisible(), true);
  await field.fill('TEST-SAMPLE');
  await field.press('Tab');
  await bubble.waitFor({ state: 'hidden' });
  console.log('PASS: the field bubble stays clear of the input and advances after a committed edit');
} finally {
  await browser?.close();
  server.close();
}
