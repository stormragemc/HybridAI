import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { availableParallelism, cpus, platform, arch, release } from 'node:os';
import { percentile } from './model.js';
import { benchmarkTrials } from './trials.js';

const execute = promisify(execFile);
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const esbuild = require('esbuild');
const localOnly = process.argv.includes('--local-only');
const proxy = process.env.BENCH_PROXY;
const downloadCa = process.env.BENCH_PUBLIC_CA;
const allowUntrustedTls = process.env.BENCH_ALLOW_UNTRUSTED_TLS === '1';
const models = await Promise.all(
  ['interaction-friction', 'interaction-friction-v2'].map((name) =>
    readFile('model/' + name + '.json', 'utf8')
  )
);
const bundle = await esbuild.build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
import {createFrictionReader} from './src/reader.js';
import {checkModel,predict} from './src/model.js';
import {extendFeatures} from './src/model-features.js';
import {fastSignals,extractFeatures} from './src/signals.js';
import {summarizeInteractions} from './src/interaction.js';
const models=[${models.join(',')}];
window.__benchCode={
  predict,checkModel,extendFeatures,fastSignals,extractFeatures,summarizeInteractions,models,
  attach(callback){const reader=createFrictionReader({model:models[1],onReading:callback});reader.start();return reader;}
};
const start=()=>{
  window.__frictionProbe=[];
  const readers=models.map((model,index)=>createFrictionReader({model,onReading(reading){window.__frictionProbe[index]=reading}}));
  readers.forEach(reader=>reader.start());
  window.__frictionReset=()=>readers.forEach(reader=>reader.markStep());
  window.__frictionStop=()=>readers.forEach(reader=>reader.stop());
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
`
  },
  bundle: true,
  write: false,
  format: 'iife'
});
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = resolve('.' + path);
  if (path === '/benchmark-empty') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>Timing target</title><button>Control</button>');
    return;
  }
  if (!['demo', 'src', 'model', 'training'].some((dir) => file.startsWith(resolve(dir) + sep))) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    res
      .writeHead(200, { 'Content-Type': types[file.split('.').at(-1)] ?? 'application/octet-stream' })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const localhost = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium
  .launch({
    executablePath: process.env.BENCH_CHROMIUM || undefined,
    args: ['--enable-precise-memory-info'],
    proxy: proxy ? { server: proxy, bypass: '127.0.0.1' } : undefined,
    headless: true
  })
  .catch((error) => {
    server.close();
    throw error;
  });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const recording = [];
const limitations = [];
const facts = [];
const add = async (page, name, expected) => {
  await delay(380);
  const reading = await page.evaluate(() =>
    window.__frictionProbe?.map(
      ({ probabilities, interaction, pageResponse, fastKind, fast, score, reaction }) => ({
        probabilities,
        interaction,
        pageResponse,
        fastKind,
        fast,
        score,
        reaction
      })
    )
  );
  const describe = ({ probabilities, fastKind, fast, score, reaction }) => {
    const top = Object.entries(probabilities ?? {}).sort((a, b) => b[1] - a[1])[0];
    const modelScore = probabilities
      ? ['blocked', 'lost', 'confused', 'frustrated'].reduce((a, k) => a + probabilities[k], 0)
      : 0;
    return {
      class: top?.[0],
      modelHelp: +modelScore.toFixed(3),
      fastKind,
      fast,
      offerSignal: score >= 0.65,
      score: +score.toFixed(3),
      reaction: +reaction.toFixed(3)
    };
  };
  if (reading?.length !== 2) throw Error('Browser detector not running');
  const pair = {
    case: name,
    expected,
    v1: describe(reading[0]),
    v2: describe(reading[1]),
    interaction: reading[1].interaction,
    response: reading[1].pageResponse
  };
  recording.push(pair);
};
const reset = async (page) => page.evaluate(() => window.__frictionReset());
async function run(name, url, work) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: allowUntrustedTls,
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { width: 1200, height: 850 }
  });
  await context.addInitScript({ content: bundle.outputFiles[0].text });
  if (!url.includes('127.0.0.1')) {
    await context.route('**/*', (route) => {
      const requested = new URL(route.request().url());
      if (
        requested.origin !== new URL(url).origin ||
        ['image', 'font', 'media'].includes(route.request().resourceType())
      )
        return route.abort();
      if (name !== 'IRCC' || !downloadCa) return route.continue();
      if (route.request().resourceType() !== 'document') return route.abort();
      return execute('curl', ['-fsSL', '--max-time', '10', '--cacert', downloadCa, requested.href], {
        encoding: 'buffer',
        maxBuffer: 2 * 1024 * 1024
      }).then(
        ({ stdout }) =>
          route.fulfill({ body: stdout, status: 200, contentType: 'text/html; charset=utf-8' }),
        () => route.abort()
      );
    });
  }
  const page = await context.newPage();
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (!response?.ok()) throw Error('HTTP ' + response?.status());
    await work(page);
  } catch (error) {
    limitations.push({ site: name, error: error.message.split('\n')[0] });
  } finally {
    await context.close();
  }
}
const base = localhost + '/demo/';
try {
  const publicChecks = localOnly
    ? []
    : [
        () =>
          run(
            'W3C',
            'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/examples/tabs-manual/',
            async (page) => {
              await page.getByRole('tab').first().focus();
              for (const key of [
                'ArrowRight',
                'Enter',
                'ArrowLeft',
                'Enter',
                'ArrowRight',
                'Enter',
                'ArrowLeft',
                'Enter',
                'Tab',
                'Shift+Tab'
              ])
                await page.keyboard.press(key);
              await add(page, 'W3C · deliberate tab comparison', 'quiet');
            }
          ),
        () =>
          run('IKEA', 'https://www.ikea.com/sg/en/cat/desks-for-home-20651/', async (page) => {
            for (const key of ['Tab', 'Tab', 'Shift+Tab']) await page.keyboard.press(key);
            await add(page, 'IKEA · double-check a control', 'quiet');
          }),
        () =>
          run('Wikipedia', 'https://www.wikipedia.org/', async (page) => {
            await page.locator('#searchInput').click();
            await page.keyboard.type('river systems', { delay: 25 });
            await page.evaluate(() => navigator.clipboard.writeText(' and cities'));
            await page.keyboard.press('Control+V');
            await page.keyboard.press('Control+Z');
            await page.keyboard.press('Backspace');
            await add(page, 'Wikipedia · deliberate editing', 'quiet');
          }),
        () =>
          run(
            'IRCC',
            'https://www.canada.ca/en/immigration-refugees-citizenship/services/study-canada/study-permit.html',
            async (page) => {
              const home = page.url();
              await page
                .getByRole('link', { name: /get the right documents/i })
                .first()
                .click({ timeout: 10000 });
              await page.waitForURL(/get-documents/, { waitUntil: 'domcontentloaded', timeout: 14000 });
              const docs = page.url();
              await page.goBack({ waitUntil: 'commit', timeout: 14000 });
              await page.waitForURL(home, { waitUntil: 'domcontentloaded', timeout: 14000 });
              await page.waitForFunction(() => window.__frictionProbe?.length === 2);
              facts.push({
                site: 'IRCC',
                navigated: home !== docs && page.url() === home,
                path: 'A → B → A',
                transport: downloadCa
                  ? 'fresh public HTML rendered in Chromium'
                  : 'direct browser navigation'
              });
              await page.keyboard.press('Tab');
              await page.keyboard.press('Tab');
              await add(page, 'IRCC · keyboard after intentional backtrack', 'quiet');
            }
          )
      ];
  await Promise.all(publicChecks.map((check) => check()));
  await run('Interaction lab', base + 'interactions.html', async (page) => {
    await page.getByRole('button', { name: 'Open two-control dialog' }).click();
    for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Escape']) await page.keyboard.press(key);
    await add(page, 'Lab · normal dialog navigation and dismissal', 'quiet');
    await reset(page);
    await page.getByRole('button', { name: 'Open two-control dialog' }).click();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      await delay(130);
    }
    await add(page, 'Lab · repeated dialog cycling without exit', 'help');
    await page.keyboard.press('Escape');
    await reset(page);
    await page.locator('#notes-field').focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Submit notes' }).focus();
    await page.keyboard.press('Enter');
    await page.getByLabel('Report category').focus();
    await page.keyboard.press('ArrowDown');
    await add(page, 'Lab · newline, submit and arrow', 'quiet');
    await reset(page);
    await page.getByRole('button', { name: 'Check title' }).click();
    await page.getByLabel('Required title').click();
    await page.evaluate(() => navigator.clipboard.writeText('Example title'));
    await page.keyboard.press('Control+V');
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Y');
    await page.getByRole('button', { name: 'Check title' }).click();
    await add(page, 'Lab · fixes validation and submits', 'quiet');
    await reset(page);
    const blocked = page.getByRole('button', { name: 'Check title' });
    await page.getByLabel('Required title').fill('');
    for (let i = 0; i < 3; i++) {
      await blocked.click();
      await delay(160);
    }
    await add(page, 'Lab · repeated validation failure', 'help');
    await reset(page);
    for (const name of ['Eligibility', 'Documents', 'Eligibility'])
      await page.getByRole('tab', { name, exact: true }).click();
    await add(page, 'Lab · intentional comparison backtrack', 'quiet');
    await reset(page);
    for (const name of ['Eligibility link', 'Documents link', 'Eligibility link'])
      await page.getByRole('link', { name, exact: true }).click();
    await add(page, 'Lab · intentional URL backtrack', 'quiet');
    await reset(page);
    for (let i = 0; i < 8; i++) {
      const name = i % 2 === 0 ? 'Documents' : 'Eligibility';
      await page.getByRole('link', { name: name + ' link', exact: true }).click();
      await delay(160);
    }
    await add(page, 'Lab · repeated URL loop without progress', 'help');
    await reset(page);
    const strip = page.locator('#strip');
    await strip.scrollIntoViewIfNeeded();
    const b = await strip.boundingBox();
    async function drag() {
      await page.mouse.move(b.x + b.width - 55, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width - 145, b.y + b.height / 2, { steps: 8 });
      await page.mouse.up();
    }
    await drag();
    await add(page, 'Lab · working horizontal drag', 'quiet');
    await page.getByRole('checkbox', { name: 'Lock dragging' }).check();
    await reset(page);
    await strip.scrollIntoViewIfNeeded();
    for (let i = 0; i < 3; i++) {
      await drag();
      await delay(150);
    }
    await add(page, 'Lab · three unresponsive horizontal drags', 'help');
    await reset(page);
    await page.getByLabel('Report category').focus();
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    const cdp = await page.context().newCDPSession(page);
    const pointer = page.getByRole('button', { name: 'Sample press' });
    await pointer.scrollIntoViewIfNeeded();
    const spot = await pointer.boundingBox();
    const x = Math.round(spot.x + spot.width / 2);
    const y = Math.round(spot.y + spot.height / 2);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
      pointerType: 'pen'
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
      pointerType: 'pen'
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.locator('#notes-field').focus();
    await cdp.send('Input.imeSetComposition', { text: '試', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.insertText', { text: '試' });
    await add(page, 'Lab · emulated touch, pen, held key and IME', 'quiet');
  });
  await run('Response lab', base + 'responses.html', async (page) => {
    await page.locator('#case').selectOption('loading');
    const button = page.getByRole('button', { name: 'Attempt step' });
    for (let i = 0; i < 3; i++) {
      await button.click();
      await delay(120);
    }
    await add(page, 'Lab · retries during related loading', 'quiet');
    await delay(2250);
    await add(page, 'Lab · related loading finishes', 'quiet');
    await page.locator('#case').selectOption('unrelated');
    for (let i = 0; i < 4; i++) {
      await button.click();
      await delay(115);
    }
    await add(page, 'Lab · retries with unrelated activity', 'help');
  });
  const counts = {};
  for (const model of ['v1', 'v2']) {
    const misses = recording
      .filter((r) => r.expected === 'help' && !r[model].offerSignal)
      .map((r) => r.case);
    const falseOffers = recording
      .filter((r) => r.expected === 'quiet' && r[model].offerSignal)
      .map((r) => r.case);
    counts[model] = { misses, falseOffers };
  }
  const localPerformance = await performanceChecks();
  localPerformance.demoNavigationToModelReadyMs = await startupChecks();
  const endToEnd = await productChecks();
  console.log(
    JSON.stringify(
      {
        evidence: 'scripted browser checks',
        hardware: {
          platform: platform(),
          arch: arch(),
          kernel: release(),
          cpu: cpus()[0].model,
          availableParallelism: availableParallelism(),
          chromium: browser.version(),
          node: process.version,
          viewport: [1200, 850]
        },
        browserCases: recording.length,
        counts,
        observations: recording,
        facts,
        limitations,
        localPerformance,
        endToEnd
      },
      null,
      2
    )
  );
} finally {
  await browser.close();
  server.close();
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { n: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
}

async function performanceChecks() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 850 } });
  await context.addInitScript({ content: bundle.outputFiles[0].text });
  const page = await context.newPage();
  try {
    await page.goto(localhost + '/benchmark-empty');
    await page.waitForFunction(() => typeof window.__frictionStop === 'function');
    const timing = await page.evaluate(() => {
      window.__frictionStop();
      const {
        models,
        checkModel,
        predict,
        extendFeatures,
        fastSignals,
        extractFeatures,
        summarizeInteractions
      } = window.__benchCode;
      const events = Array.from({ length: 142 }, (_, i) => ({
        type: 'move',
        t: i * 44,
        x: (i * 4) % 280,
        y: 120 + Math.sin(i) * 4
      }));
      events.push({
        type: 'press',
        t: 6700,
        x: 140,
        y: 120,
        id: 1,
        interactive: true,
        pointerType: 'mouse'
      });
      const now = 7000;
      const raw = JSON.stringify(models[1]);
      const compute = () => {
        const fast = fastSignals(events, now);
        return extendFeatures(
          extractFeatures(events, now, undefined, fast),
          summarizeInteractions(events, now),
          fast.pageResponse
        );
      };
      const features = compute();
      function measure(fn, batch, warm) {
        for (let i = 0; i < warm; i++) fn();
        return Array.from({ length: 40 }, () => {
          const t = performance.now();
          for (let i = 0; i < batch; i++) fn();
          return (performance.now() - t) / batch;
        });
      }
      return {
        warmModelParseAndValidateMs: measure(() => checkModel(JSON.parse(raw)), 8, 16),
        v1PredictionMs: measure(() => predict(models[0], features.slice(0, 43)), 200, 400),
        v2PredictionMs: measure(() => predict(models[1], features), 200, 400),
        v2FeaturesAndPredictionMs: measure(() => predict(models[1], compute()), 60, 120)
      };
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const snapshot = async () => {
      const values = Object.fromEntries(
        (await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value])
      );
      return { taskMs: values.TaskDuration * 1000, heapBytes: values.JSHeapUsedSize };
    };
    const overhead = { withoutReader: [], withReader: [] };
    for (let trial = 0; trial < 3; trial++) {
      for (const enabled of trial % 2 === 0 ? [false, true] : [true, false]) {
        await page.evaluate((enabled) => {
          window.__benchState = { samples: 0 };
          if (enabled)
            window.__benchState.reader = window.__benchCode.attach(() => window.__benchState.samples++);
        }, enabled);
        const start = await snapshot();
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              let step = 0;
              const input = setInterval(() => {
                document.querySelector('button').dispatchEvent(
                  new PointerEvent('pointermove', {
                    bubbles: true,
                    pointerType: 'mouse',
                    clientX: 60 + (step % 20),
                    clientY: 40
                  })
                );
                if (++step === 125) {
                  clearInterval(input);
                  resolve();
                }
              }, 16);
            })
        );
        const end = await snapshot();
        const readings = await page.evaluate(() => {
          const { samples, reader } = window.__benchState;
          reader?.stop();
          return samples;
        });
        overhead[enabled ? 'withReader' : 'withoutReader'].push({
          taskMs: end.taskMs - start.taskMs,
          heapChangeBytes: end.heapBytes - start.heapBytes,
          readings
        });
      }
    }
    return {
      unit: 'milliseconds per operation, distribution over 40 batch averages',
      distribution: Object.fromEntries(
        Object.entries(timing).map(([key, values]) => [key, distribution(values)])
      ),
      overhead: {
        method:
          'Three paired two-second target-renderer probes. TaskDuration is a proxy for renderer work. Heap changes include GC and are not retained memory.',
        ...overhead
      }
    };
  } finally {
    await context.close();
  }
}

async function productChecks() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 850 } });
  const page = await context.newPage();
  const trials = [];
  try {
    await page.goto(localhost + '/demo/index.html');
    await page.waitForFunction(() => document.querySelector('#mode')?.textContent === 'Live input');
    const exportButton = page.locator('#export');
    const show = page.getByRole('button', { name: 'Show me' });
    const destination = page.locator('#destination');
    await exportButton.waitFor();
    for (let run = 0; run < 20; run++) {
      await page.getByRole('button', { name: 'Reset session' }).click();
      await page.evaluate(() => {
        const button = document.querySelector('#help');
        function accept(event) {
          const outline = document.querySelector('#destination');
          const acceptedAt = event.timeStamp;
          requestAnimationFrame(() => {
            window.__assistTiming = {
              start: window.__trialStart,
              accepted: acceptedAt,
              highlight: performance.now(),
              correctCue: outline.hasAttribute('data-highlighted') && document.activeElement === outline
            };
          });
        }
        window.__assistTiming = null;
        window.__trialStart = performance.now();
        button.addEventListener('click', accept, { capture: true, once: true });
      });
      await exportButton.click({ force: true });
      await exportButton.click({ force: true });
      await show.click({ timeout: 2000 });
      await page.waitForFunction(() => window.__assistTiming !== null);
      const timing = await page.evaluate(() => window.__assistTiming);
      const choice = await destination.locator('option').nth(1).getAttribute('value');
      await destination.selectOption(choice);
      await exportButton.click();
      await page.waitForFunction(() =>
        document.querySelector('#task-status').textContent.includes('Report exported')
      );
      const ended = await page.evaluate(() => performance.now());
      trials.push({
        id: 'local-' + (run + 1),
        arm: 'proactive',
        source: 'local-preset',
        start: run === 0 ? 'fresh-context' : 'warm',
        completed: true,
        accepted: true,
        unsolicited: false,
        timedOut: false,
        fallback: false,
        correctCue: timing.correctCue,
        times: {
          taskStarted: timing.start,
          accepted: timing.accepted,
          highlightFrame: timing.highlight,
          progress: ended,
          taskEnded: ended
        }
      });
    }
    return {
      path: 'Two blocked presses → local rules offer help → user accepts → preset destination cue → select destination → exported',
      mode: 'local rules and preset cue, no live Gemini',
      trials: trials.length,
      correctCues: trials.filter((trial) => trial.correctCue).length,
      completions: trials.filter((trial) => trial.completed).length,
      acceptToFirstFrameMs: distribution(
        trials.map(({ times }) => times.highlightFrame - times.accepted)
      ),
      trialSummary: benchmarkTrials(trials),
      observations: trials
    };
  } finally {
    await context.close();
  }
}

async function startupChecks() {
  const values = [];
  for (let trial = 0; trial < 12; trial++) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 850 } });
    try {
      await context.addInitScript(() => {
        const observer = new MutationObserver(() => {
          if (document.querySelector('#mode')?.textContent === 'Live input') {
            performance.mark('demo-model-ready');
            observer.disconnect();
          }
        });
        observer.observe(document, { childList: true, subtree: true, characterData: true });
      });
      const page = await context.newPage();
      await page.goto(localhost + '/demo/index.html');
      await page.waitForFunction(() => performance.getEntriesByName('demo-model-ready').length > 0);
      values.push(
        await page.evaluate(() => performance.getEntriesByName('demo-model-ready')[0].startTime)
      );
    } finally {
      await context.close();
    }
  }
  return {
    ...distribution(values),
    context: 'fresh browser context, warm Chromium process, local HTTP'
  };
}
