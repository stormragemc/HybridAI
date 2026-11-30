import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { MODEL_ID, TRACE_FORMAT } from '../recorder/metrics.js';
import { loadModels } from './model.js';
import { benchmarkSessions } from './sessions.js';
import { scenarios } from './pilot-scenarios.js';
import { holdoutScenarios } from './refinement-scenarios.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { build } = require('esbuild');
const execute = promisify(execFile);
const useV3 = process.argv.includes('--v3');
const catalog = process.argv.includes('--holdout') ? holdoutScenarios : scenarios;
const selected = process.argv.slice(2).filter((arg) => !['--v3', '--holdout'].includes(arg));
const tasks = selected.length ? catalog.filter(({ id }) => selected.includes(id)) : catalog;
if (!tasks.length || (selected.length && tasks.length !== new Set(selected).size)) {
  throw new Error('Pass task IDs from the selected scenario list or omit IDs to run all scenarios.');
}
const model = JSON.stringify(loadModels()[useV3 ? 'v3' : 'v2']);
const injection = await build({
  stdin: {
    resolveDir: new URL('..', import.meta.url).pathname,
    contents: `
import {createFrictionReader} from './src/reader.js';
import {SAMPLE_INTERVAL_MS,toSample} from './recorder/metrics.js';
if (window === window.top) {
  const start = async () => {
    const doc = await window.__pilotOpen(location.href);
    if (!doc) return;
    const offset = Date.now() - doc.startedAt - performance.now();
    let last = -Infinity;
    const reader = createFrictionReader({
      model: ${model},
      documentVisits:doc.visits.map(({t,routeId})=>({t:t-offset,routeId})),
      onReading(reading) {
        const now = performance.now();
        if (now-last < SAMPLE_INTERVAL_MS) return;
        last = now;
        window.__pilotSample(toSample(reading,offset+now,doc.step)).catch(()=>{});
      }
    });
    reader.start();
    window.__pilotReady = true;
    addEventListener('pagehide', () => reader.stop(), {once:true});
  };
  addEventListener('DOMContentLoaded', start, {once:true});
  addEventListener('pageshow', (event) => {if (event.persisted) void start();});
}
`
  },
  bundle: true,
  write: false,
  format: 'iife'
});

const proxy = process.env.BENCH_PROXY;
const publicCa = process.env.BENCH_PUBLIC_CA;
const publicFiles = new Map();
const browserAgent =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const browser = await chromium.launch({
  executablePath: process.env.BENCH_CHROMIUM || undefined,
  proxy: proxy ? { server: proxy } : undefined,
  headless: true
});

async function routePublicTraffic(route, origin, htmlTransport, site) {
  const request = route.request();
  const url = new URL(request.url());
  const type = request.resourceType();
  if (!['GET', 'HEAD'].includes(request.method()) || url.origin !== origin) return route.abort();
  if (['font', 'media', 'image'].includes(type)) return route.abort();
  if (!htmlTransport) return route.continue();
  const contentType = {
    document: 'text/html; charset=utf-8',
    stylesheet: 'text/css',
    script: 'text/javascript'
  }[type];
  const essentialScript =
    site === 'W3C' && /tabs-(manual|automatic)|dialog\.js|utils\.js|examples\.js/.test(url.pathname);
  if (type !== 'document' && !(site === 'W3C' && type === 'stylesheet') && !essentialScript)
    return route.abort();
  if (!publicFiles.has(url.href)) {
    publicFiles.set(
      url.href,
      execute(
        'curl',
        ['-fsSL', '--max-time', '14', '--cacert', publicCa, '-A', browserAgent, url.href],
        { encoding: 'buffer', maxBuffer: 3_000_000 }
      ).catch((error) => {
        publicFiles.delete(url.href);
        throw error;
      })
    );
  }
  try {
    const { stdout } = await publicFiles.get(url.href);
    return route.fulfill({ body: stdout, status: 200, contentType });
  } catch {
    return route.abort();
  }
}

async function clickPublicLink(page, pattern) {
  const links = await page.locator('a[href]:visible').evaluateAll(
    (elements, { source, flags }) => {
      const match = new RegExp(source, flags);
      return elements
        .map((element, index) => ({ index, href: element.href }))
        .filter(
          ({ href }) => new URL(href).origin === location.origin && match.test(new URL(href).pathname)
        );
    },
    { source: pattern.source, flags: pattern.flags }
  );
  if (!links.length) throw Error('No visible same-origin link for ' + pattern);
  const element = page.locator('a[href]:visible').nth(links[0].index);
  if ((await element.getAttribute('target')) === '_blank') {
    await element.evaluate((node) => node.removeAttribute('target'));
  }
  const before = page.url();
  await element.press('Enter', { noWaitAfter: true });
  if (page.url() === before && new URL(links[0].href).pathname !== new URL(before).pathname) {
    await page.waitForURL((url) => url.pathname === new URL(links[0].href).pathname, {
      waitUntil: 'domcontentloaded',
      timeout: 16_000
    });
  }
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => window.__pilotReady);
}

async function settlePage(page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => window.__pilotReady);
}

async function perform(page, [operation, first, second], wait, marker) {
  switch (operation) {
    case 'visible':
      await page.getByText(first).filter({ visible: true }).first().waitFor({ state: 'visible' });
      break;
    case 'assert':
      await page.locator(first).first().waitFor({ state: 'visible' });
      break;
    case 'link':
      await clickPublicLink(page, first);
      break;
    case 'back':
      await page.goBack({ waitUntil: 'domcontentloaded' });
      await settlePage(page);
      break;
    case 'loop':
      for (let i = 0; i < second; i++) {
        await clickPublicLink(page, first);
        await wait(320);
        await page.goBack({ waitUntil: 'domcontentloaded' });
        await settlePage(page);
        await wait(280);
      }
      break;
    case 'find':
      // Find-in-page does not deliver its text to the detector, as with browser find.
      return page.evaluate((query) => window.find(query, false, false, true), first);
    case 'read': {
      const { width, height } = page.viewportSize();
      await page.mouse.move(width * 0.7, height * 0.63, { steps: 6 });
      for (let i = 0; i < 3; i++) {
        await page.mouse.wheel(0, Math.round(first / 3));
        await wait(150);
      }
      break;
    }
    case 'keys':
      for (const key of first) {
        await page.keyboard.press(key);
        await wait(145);
      }
      break;
    case 'focus':
      await page.locator(first).first().focus();
      break;
    case 'click':
      await page.getByRole(first, { name: second }).first().click();
      await settlePage(page);
      break;
    case 'select':
      await page.locator(first).first().selectOption({ label: second });
      break;
    case 'selected':
      if ((await page.locator(first).first().inputValue()) !== second)
        throw Error('Unexpected selected value');
      break;
    case 'type':
      await page.keyboard.type(first, { delay: 65 });
      break;
    case 'mark':
      marker('need-help');
      break;
    case 'recover':
      await page.keyboard.press(first);
      marker('recovered');
      break;
    default:
      throw Error('Unknown action ' + operation);
  }
}

async function collect(task) {
  const origin = new URL(task.url).origin;
  const htmlTransport = Boolean(publicCa);
  const transport = htmlTransport ? 'fresh public HTML via HTTPS' : 'live browser';
  const profile = Number(task.id.slice(-2)) % 4;
  const wait = (ms) => delay(ms + profile * 35);
  const context = await browser.newContext({
    ignoreHTTPSErrors: process.env.BENCH_ALLOW_UNTRUSTED_TLS === '1',
    viewport: profile % 2 ? { width: 1280, height: 800 } : { width: 1130, height: 740 },
    serviceWorkers: 'block'
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.setDefaultNavigationTimeout(13000);
  const routeIds = new Map();
  const samples = [];
  const markers = [];
  const visits = [];
  const actions = [];
  let startedAt = Date.now();
  const now = () => Date.now() - startedAt;
  const marker = (type) => markers.push({ type, t: now() });
  let operation;
  try {
    await context.route('**/*', (route) => routePublicTraffic(route, origin, htmlTransport, task.site));
    await context.exposeBinding('__pilotOpen', ({ frame }, href) => {
      const url = new URL(href);
      if (frame !== page.mainFrame() || url.origin !== origin) return null;
      if (!visits.length) startedAt = Date.now();
      const key = url.pathname + url.search;
      if (!routeIds.has(key)) routeIds.set(key, routeIds.size + 1);
      const visit = { type: 'document', t: now(), routeId: routeIds.get(key) };
      markers.push(visit);
      visits.push(visit);
      return { startedAt, step: visits.length, visits: visits.filter((item) => now() - item.t <= 8000) };
    });
    await context.exposeBinding('__pilotSample', ({ frame }, sample) => {
      if (frame === page.mainFrame()) samples.push(sample);
    });
    await context.addInitScript({ content: injection.outputFiles[0].text });
    const response = await page.goto(task.url, { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) throw Error('Public route returned HTTP ' + response?.status());
    await settlePage(page);
    // Drop optional cookie banners in the disposable context before the timed interaction.
    const cookie = page
      .getByRole('button', { name: /^(reject additional cookies|only necessary|reject all)$/i })
      .first();
    if (await cookie.isVisible()) await cookie.click({ timeout: 2000 });
    for (const action of task.actions) {
      operation = action[0];
      const result = await perform(page, action, wait, marker);
      actions.push({ type: operation, t: now(), ...(typeof result === 'boolean' && { found: result }) });
      await wait(310);
    }
    await wait(1050);
    if (!samples.some((sample) => sample.active)) throw Error('No active detector samples');
    const run = {
      id: 'pilot-' + task.id,
      siteCode: task.site,
      taskCode: task.id,
      model: useV3 ? MODEL_ID : 'synthetic-gbdt-v2',
      status: 'complete',
      label: task.expected === 'help' ? 'marked' : 'no-help',
      outcome: task.expected === 'quiet' ? 'completed' : 'not-completed',
      elapsedMs: now(),
      markers,
      samples: samples.sort((a, b) => a.t - b.t)
    };
    return {
      task: task.id,
      site: task.site,
      description: task.description,
      expected: task.expected,
      start: task.url,
      transport,
      actions,
      run
    };
  } catch (error) {
    return {
      task: task.id,
      site: task.site,
      description: task.description,
      expected: task.expected,
      start: task.url,
      transport,
      actions,
      error: {
        operation,
        detail: error.message
          .replace(/\x1b\[[0-9;]*m/g, '')
          .split('\n')
          .filter(Boolean)
          .slice(0, 7)
          .join(' ')
          .replace(/\s+/g, ' ')
      }
    };
  } finally {
    await context.close();
  }
}

try {
  const collected = [];
  const queue = [...tasks];
  await Promise.all(
    Array.from({ length: Math.min(5, queue.length) }, async () => {
      while (queue.length) {
        const task = queue.shift();
        const trial = await collect(task);
        collected.push(trial);
        console.error(
          task.id,
          task.site,
          trial.error ? JSON.stringify(trial.error) : trial.run.samples.length + ' samples'
        );
      }
    })
  );
  collected.sort((a, b) => a.task.localeCompare(b.task));
  const data = {
    format: TRACE_FORMAT,
    evidence: 'scripted-browser-pilot',
    runs: collected.flatMap(({ run }) => (run ? [run] : []))
  };
  const scored = benchmarkSessions([{ participant: 'scripted-pilot', data }]);
  const receipts = collected.map(({ run, ...receipt }) => ({
    ...receipt,
    ...(run && {
      elapsedMs: run.elapsedMs,
      samples: run.samples.length,
      documents: run.markers.filter(({ type }) => type === 'document').length,
      marks: run.markers.filter(({ type }) => type !== 'document')
    })
  }));
  const result = {
    evidence: 'Prelabelled browser scenarios, no human participants',
    chromium: browser.version(),
    planned: tasks.length,
    recorded: data.runs.length,
    activeSamples: data.runs.reduce(
      (total, { samples }) => total + samples.filter(({ active }) => active).length,
      0
    ),
    ...scored,
    receipts
  };
  if (process.env.BENCH_PILOT_TRACES)
    await writeFile(process.env.BENCH_PILOT_TRACES, gzipSync(JSON.stringify(data)));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
