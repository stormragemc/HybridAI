import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { parseFirebaseConfig } from '../root/config.js';
import { buildPrompt, clarificationFor, compactContext, interpretCue, retrieveContext, targetKey } from '../root/guidance-core.js';
import { projectContext, safeText } from '../root/scan-policy.js';

const require = createRequire(import.meta.url);
const npxModules = process.env.PATH.split(delimiter).filter((entry) => /node_modules[\\/]\.bin$/.test(entry))
  .map((entry) => entry.slice(0, entry.lastIndexOf('.bin')));
const { chromium } = require(require.resolve('playwright', { paths: [...npxModules, process.cwd()] }));
const fixture = process.argv.includes('--fixture');
const refinedOnly = process.argv.includes('--refined-only');
const recordDir = process.env.FIRELENS_RECORD_DIR;
const ids = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const base = '0c434b342aec555848ac100c14a21747fb18d672';
const baselineFile = (file) => readFile(new URL('./baseline/' + file, import.meta.url), 'utf8');
const config = fixture ? null : parseFirebaseConfig(process.env.FIREBASE_CONFIG_JSON || '');
const debugToken = process.env.FIREBASE_APPCHECK_DEBUG_TOKEN?.trim();
if (!fixture && !debugToken) throw Error('The FIREBASE_APPCHECK_DEBUG_TOKEN secret is missing.');

const relay = `
  window.__outbox = [];
  window.chrome ??= {};
  Object.defineProperty(chrome, 'runtime', { configurable: true, value: {
    onMessage: { addListener(listener) { window.__receiver = listener; } },
    sendMessage(msg) { window.__outbox.push(msg); return Promise.resolve({ok:true}); }
  }});
`;
const legacyCode = await baselineFile('content.js');
const refinedCode = await readFile('dist/content.js', 'utf8');
const exactPromptSource = (await baselineFile('background.js')).match(/const promptText = (\[\s*\x60Goal:[\s\S]*?\]\.join\('\\n'\));/)?.[1];
if (!exactPromptSource) throw Error('Could not locate the baseline prompt.');
const legacyPrompt = new Function('session', 'trigger', 'context', 'lists', 'visibleElements', 'offscreenButtons', 'recentHistory', 'return ' + exactPromptSource);

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: fixture ? 'export {};' : `
    export {createFirebaseGuide as refined} from './root/firebase-guide.js';
    export {createFirebaseGuide as legacy} from 'legacy:firebase-guide.js';
  ` },
  plugins: [{
    name: 'frozen-provider',
    setup(builder) {
      builder.onResolve({ filter: /^legacy:/ }, (args) => ({ path: args.path.slice(7), namespace: 'baseline' }));
      builder.onResolve({ filter: /^\.\/guidance-prompt\.js$/, namespace: 'baseline' }, () =>
        ({ path: 'guidance-prompt.js', namespace: 'baseline' }));
      builder.onLoad({ filter: /./, namespace: 'baseline' }, async (args) =>
        ({ contents: await baselineFile(args.path), resolveDir: process.cwd(), loader: 'js' }));
    }
  }],
  bundle: true, format: 'esm', platform: 'browser', write: false
});
const server = createServer((request, response) => {
  if (request.url === '/provider.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(outputFiles[0].text);
  } else {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Firelens evaluation runner</title>');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const tabUrl = 'https://www.w3.org/WAI/ARIA/apg/patterns/tabs/examples/tabs-manual/';
const cases = [
  { id: 'youtube', url: 'https://www.youtube.com/watch?v=aircAruvnKk', goal: 'Open the transcript for this video.',
    alternatives: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    steps: [
      { control: '#expand, button[aria-label="Show more"]', label: /more/i, verify: 'ytd-text-inline-expander[is-expanded], ytd-video-description-transcript-section-renderer button', kind: 'expanded' },
      { control: 'button[aria-label="Show transcript"], [role="button"][aria-label="Show transcript"], ytd-video-description-transcript-section-renderer button',
        buttonName: /^show transcript$/i, label: /show transcript/i,
        verify: 'ytd-transcript-segment-renderer, transcript-segment-view-model', verifyTimeout: 8_500, kind: 'appears', outcomeLabel: 'Transcript' }
    ] },
  { id: 'youtube-search', url: 'https://www.youtube.com/', goal: 'Put the cursor in the YouTube search box.',
    alternatives: ['https://www.youtube.com/@3blue1brown'],
    steps: [{ control: 'input[name="search_query"], [role="combobox"][aria-label="Search"]', label: /^Search$/i,
      verify: 'input[name="search_query"]:focus, [role="combobox"][aria-label="Search"]:focus', kind: 'none' }] },
  { id: 'tabs', url: tabUrl, goal: 'Open the Carl Andersen tab in the example.',
    steps: [{ control: '[role=tab]:has-text("Carl Andersen")', label: /Carl Andersen/i,
      verify: '[role=tab][aria-selected=true]:has-text("Carl Andersen")', kind: 'activated' }] },
  { id: 'dialog', url: 'https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/dialog/',
    goal: 'Open the dialog for a new delivery address.',
    steps: [{ control: 'button:has-text("Add Delivery Address")', label: /^Add Delivery Address$/i,
      verify: '[role=dialog]:visible', kind: 'appears' }] },
  { id: 'python', url: 'https://docs.python.org/3/tutorial/index.html', goal: 'Open the More Control Flow Tools chapter.',
    steps: [{ control: 'main a[href="controlflow.html"], .body a[href="controlflow.html"]', label: /More Control Flow Tools/i,
      path: /\/controlflow\.html$/, kind: 'navigated' }] },
  { id: 'mdn', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide',
    goal: 'Open the JavaScript guide chapter Grammar and types.',
    steps: [{ control: 'a[href$="/Guide/Grammar_and_types"]', label: /grammar and types/i,
      path: /\/Guide\/Grammar_and_types$/i, kind: 'navigated' }] },
  { id: 'clarify', url: tabUrl, goal: 'Open the tab I need.',
    clarify: true, answer: 'The Carl Andersen tab.',
    steps: [{ control: '[role=tab]:has-text("Carl Andersen")', label: /Carl Andersen/i,
      verify: '[role=tab][aria-selected=true]:has-text("Carl Andersen")', kind: 'activated' }] }
];

const selected = cases.filter((entry) => ids.length === 0 || ids.includes(entry.id));
const fixtures = { simulatedProvider: fixture, directBrowserNavigation: !process.env.FIRELENS_PUBLIC_HTML, base };
const execute = promisify(execFile);
const cached = new Map();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = [];
const gap = Number(process.env.FIRELENS_REQUEST_GAP_MS || 13000);
let previousRequestAt = 0;
async function generateLive(modelPage, variant, prompt, picture) {
  let result;
  let throttleMs = 0;
  let calls = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const waiting = Math.max(0, previousRequestAt + (attempt ? 30000 : gap) - performance.now());
    if (waiting) {
      const mark = performance.now();
      await wait(waiting);
      throttleMs += performance.now() - mark;
    }
    previousRequestAt = performance.now();
    calls++;
    result = await modelPage.evaluate(async ({ variant, prompt, picture }) => {
      try {
        const data = await window.guides[variant].generate({ prompt, screenshot: picture }, new AbortController().signal);
        return { source: data.inferenceSource, text: data.text };
      } catch (error) {
        return { error: String(error?.code || error?.name || 'unknown'), status: Number(error?.customErrorData?.status ?? 0) };
      }
    }, { variant, prompt, picture });
    if (result.status !== 429) break;
  }
  return { ...result, throttleMs, calls };
}
const shield = (error) => ({ code: String(error?.code || error?.name || 'Error'), status: Number(error?.customErrorData?.status ?? 0) });

async function webPage(browser, variant, url) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: Boolean(process.env.FIRELENS_PROXY),
    viewport: { width: 1250, height: 860 },
    ...(recordDir ? { recordVideo: { dir: recordDir, size: { width: 1250, height: 860 } } } : {})
  });
  await context.addInitScript({ content: relay + '\n' + (variant === 'legacy' ? legacyCode : refinedCode) });
  const origin = new URL(url).origin;
  // The public YouTube interface needs its normal scripts and transcript requests.
  if (!process.env.FIRELENS_PUBLIC_HTML && origin === 'https://www.youtube.com') {
    return { page: await context.newPage(), context };
  }
  await context.route('**/*', async (route) => {
    const req = route.request();
    const href = req.url();
    const host = new URL(href);
    const asset = ['stylesheet', 'script'].includes(req.resourceType())
      && ['github.githubassets.com', 'www.gstatic.com', 's.ytimg.com'].includes(host.hostname);
    if (!['GET', 'HEAD'].includes(req.method()) || (host.origin !== origin && !asset)
      || ['media', 'font', 'image'].includes(req.resourceType())) return route.abort();
    if (!process.env.FIRELENS_PUBLIC_HTML) return route.continue();
    const type = req.resourceType();
    const w3cAsset = origin === 'https://www.w3.org'
      && (type === 'stylesheet' || (type === 'script' && /tabs-manual|dialog\.js|utils\.js|examples\.js/.test(href)));
    if (type !== 'document' && !w3cAsset) return route.abort();
    if (!cached.has(href)) {
      cached.set(href, execute('curl', ['-fsSL', '--max-time', '12', href], { encoding: 'buffer', maxBuffer: 4_000_000 }));
    }
    try {
      const { stdout } = await cached.get(href);
      const contentType = { document: 'text/html; charset=utf-8', stylesheet: 'text/css', script: 'application/javascript' }[type];
      await route.fulfill({ body: stdout, contentType });
    } catch { await route.abort(); }
  });
  const page = await context.newPage();
  return { page, context };
}

const send = (page, message) => page.evaluate((payload) => new Promise((resolve) => {
  const pending = window.__receiver(payload, {}, resolve);
  if (pending !== true) queueMicrotask(() => resolve(null));
}), message);

async function runCase(browser, modelPage, variant, task) {
  const { page, context } = await webPage(browser, variant, task.url);
  const row = { trial: task.id, variant, completed: false, modelCalls: 0, promptCharacters: 0, screenshotBytes: 0, steps: [] };
  if (task.id === 'youtube') {
    row.transcriptResponses = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin === 'https://www.youtube.com' && /transcript/.test(url.pathname)) {
        row.transcriptResponses.push({ path: url.pathname, status: response.status() });
      }
    });
  }
  const history = [];
  const rejected = [];
  let goal = task.goal;
  let feedback = '';
  let progress = '';
  let initial = true;
  const start = performance.now();
  try {
    for (const url of [task.url, ...(task.alternatives ?? [])]) {
      row.url = url;
      const res = await page.goto(url, {
        waitUntil: task.id.startsWith('youtube') ? 'commit' : 'domcontentloaded', timeout: 14_000
      }).catch((error) => {
        if (url === task.alternatives?.at(-1) || !task.alternatives?.length) throw error;
        return null;
      });
      if (res?.ok()) break;
      if (url === (task.alternatives?.at(-1) ?? task.url)) {
        throw Error('Public page unavailable' + (res ? ' (HTTP ' + res.status() + ')' : ''));
      }
    }
    if (task.id.startsWith('youtube')) {
      const consent = page.getByRole('button', { name: /^Reject all$/i }).first();
      if (await consent.isVisible()) await consent.click({ timeout: 2000 });
    }
    const intro = page.locator(task.steps[0].control).filter({ visible: true }).first();
    await intro.waitFor({ state: 'visible', timeout: 6000 });
    if (task.id.startsWith('youtube')) await wait(750);
    const readyAt = performance.now();
    let nextAt = readyAt;
    let step = 0;
    let declined = false;
    let scrolledStep = -1;
    let reveal = false;
    for (let attempt = 0; attempt < 5 && step < task.steps.length; attempt++) {
      const expected = task.steps[step];
      const permitted = expected.buttonName
        ? page.locator(expected.control).or(page.getByRole('button', { name: expected.buttonName })).filter({ visible: true })
        : page.locator(expected.control).filter({ visible: true });
      await send(page, { type: 'SHOW_LOADING', stepCount: step });
      const snapshot = await send(page, { type: variant === 'legacy' ? 'PREPARE_CAPTURE' : 'COLLECT_CONTEXT', reveal });
      reveal = false;
      if (!snapshot) throw Error('Could not capture browser context');
      initial = false;
      const now = performance.now();
      const localCue = variant === 'refined' ? clarificationFor(goal, snapshot) : null;
      const retrieved = variant === 'legacy' ? snapshot.elements : retrieveContext(snapshot, goal, rejected);
      const compacted = variant === 'refined' ? compactContext(projectContext(snapshot, retrieved, true)) : null;
      const candidates = compacted?.items ?? retrieved;
      const prompt = variant === 'legacy'
        ? legacyPrompt({ goal }, step ? 'click' : 'initial', snapshot, snapshot.lists, snapshot.elements,
          snapshot.offscreenButtons, history.map((instruction) => ({ instruction, action: 'click' })))
        : buildPrompt({ goal: safeText(goal, 400, true), context: compacted, progress, feedback });
      const picture = variant === 'legacy' ? (await page.screenshot({ type: 'jpeg', quality: 72 })).toString('base64') : null;
      if (picture) row.screenshotBytes += Math.round(picture.length * .75);
      let response;
      if (localCue) {
        response = { source: 'local clarification' };
      } else if (fixture) {
        row.promptCharacters += prompt.length;
        row.modelCalls++;
        const target = candidates.find((item) => expected.label.test(item.label));
        response = { source: 'fixture', text: JSON.stringify({
          action: target ? 'click' : 'wait',
          target_element_id: target?.id ?? -1,
          instruction: target ? 'Click ' + target.label : 'The target is missing.',
          target_label: target?.label, status: 'in_progress', expected_outcome: expected.kind, outcome_label: expected.outcomeLabel ?? '',
          scroll_direction: 'none'
        }) };
      } else {
        response = await generateLive(modelPage, variant, prompt, picture);
        row.modelCalls += response.calls;
        row.promptCharacters += prompt.length * response.calls;
        row.screenshotBytes += picture ? Math.round(picture.length * .75) * (response.calls - 1) : 0;
        if (response.error) {
          row.providerError = { error: response.error, status: response.status };
          break;
        }
      }
      let cue;
      try {
        if (variant === 'legacy') {
          cue = JSON.parse(response.text);
          cue.box_2d = candidates.find((item) => item.id === cue.target_element_id)?.box ?? cue.box_2d;
        } else {
          cue = localCue ?? interpretCue(response.text, candidates);
          if (cue.target) cue.target = retrieved.find(({ id }) => id === cue.target.id);
        }
      } catch {
        row.steps.push({ outcome: 'invalid model response', modelMs: Math.round(performance.now() - now) });
        break;
      }
      const rendered = await send(page, { type: 'RENDER_GUIDANCE', guidance: cue, documentId: snapshot.documentId,
        revision: snapshot.revision, captureScrollY: snapshot.scrollY, stepCount: step + 1 });
      const throttleMs = response.throttleMs ?? 0;
      const receipt = { action: cue.action, source: response.source, target: cue.target?.label ?? cue.target_label ?? '',
        targetRole: cue.target?.role ?? null,
        msFromPreviousAction: Math.round(performance.now() - nextAt - throttleMs), modelAndRenderMs: Math.round(performance.now() - now - throttleMs),
        throttleMs: Math.round(throttleMs) };
      row.steps.push(receipt);
      if (variant === 'refined' && !rendered?.ok) {
        receipt.outcome = rendered?.targetLost ? 'target changed before rendering' : 'page changed before rendering';
        nextAt = performance.now();
        continue;
      }

      if (cue.action === 'clarify' && task.clarify && !row.clarified) {
        receipt.outcome = 'useful clarification';
        row.clarified = true;
        goal += '\nUser clarification: ' + task.answer;
        nextAt = performance.now();
        continue;
      }
      if (cue.action === 'done') {
        receipt.outcome = 'premature completion';
        break;
      }
      if (task.clarify && !row.clarified) {
        receipt.outcome = 'assumed unspecified goal';
        break;
      }
      // Accept any independently approved waypoint, including duplicate links to the same destination.
      const controls = (await permitted.all()).slice(0, 6);
      const overlay = page.locator('#gemini-visual-guide-host');
      const highlight = overlay.locator('#highlightBox:visible').first();
      async function actionablePoint() {
        if (!await highlight.isVisible()) return null;
        const cueRect = await highlight.boundingBox();
        if (!cueRect) return null;
        const point = { x: cueRect.x + cueRect.width / 2, y: cueRect.y + cueRect.height / 2 };
        for (const acceptable of controls) {
          const hits = await acceptable.evaluate((node, { x, y }) => node.contains(document.elementFromPoint(x, y)), point, { timeout: 1000 })
            .catch(() => false);
          if (hits) return point;
        }
        return null;
      }
      let correct = await actionablePoint();
      const showsScroll = await overlay.locator('#scrollIndicator').isVisible();
      if (!correct && (showsScroll || cue.action === 'scroll') && expected.label.test(receipt.target)) {
        for (const acceptable of controls) {
          await acceptable.evaluate((node) => node.scrollIntoView({ block: 'center' }), null, { timeout: 3500 }).catch(() => {});
          await wait(100);
          correct = await actionablePoint();
          if (correct) break;
        }
      }
      if (!correct && cue.action === 'scroll' && !receipt.target && showsScroll && scrolledStep !== step) {
        const beforeScroll = variant === 'refined'
          ? await page.evaluate(() => window.__outbox.filter(({ trigger }) => trigger === 'reveal').length) : 0;
        const moved = await page.evaluate(async (direction) => {
          const before = window.scrollY;
          window.scrollBy({ top: window.innerHeight * (direction === 'up' ? -0.65 : 0.65), behavior: 'instant' });
          await new Promise(requestAnimationFrame);
          return Math.abs(window.scrollY - before) > 10;
        }, cue.scroll_direction);
        if (moved) {
          if (variant === 'refined') {
            reveal = await page.waitForFunction((count) =>
              window.__outbox.filter(({ trigger }) => trigger === 'reveal').length > count,
            beforeScroll, { timeout: 1100 }).then(() => true, () => false);
          }
          receipt.outcome = 'followed scroll cue';
          scrolledStep = step;
          nextAt = performance.now();
          continue;
        }
      }
      if (!correct) {
        receipt.outcome = 'wrong or missing actionable highlight';
        receipt.availableControls = controls.length;
        receipt.hud = await overlay.locator('#hudStatus').textContent({ timeout: 1000 }).catch(() => null);
        const cueRect = await highlight.boundingBox({ timeout: 500 }).catch(() => null);
        if (cueRect) {
          receipt.hit = await page.evaluate(({ x, y, width, height }) => {
            const hit = document.elementFromPoint(x + width / 2, y + height / 2)?.closest('button,[role],a[href],input');
            return hit && {
              tag: hit.localName, role: hit.getAttribute('role'),
              label: (hit.getAttribute('aria-label') || hit.textContent || '').trim().slice(0, 100)
            };
          }, cueRect);
        }
        if (variant === 'refined' && cue.target && !declined) {
          await page.locator('#gemini-visual-guide-host').locator('#wrongBtn').click({ timeout: 1800 });
          const event = await page.evaluate(() => window.__outbox.at(-1));
          if (event?.trigger !== 'wrong-target') throw Error('Wrong target button did not request a replan');
          rejected.push(targetKey(cue.target));
          feedback = event.feedback;
          declined = true;
          nextAt = performance.now();
          continue;
        }
        break;
      }
      receipt.outcome = 'correct usable cue';
      if (step === 0) row.firstCorrectCueMs ??= receipt.msFromPreviousAction;
      if (recordDir) {
        await page.mouse.move(correct.x, correct.y);
        await wait(1400);
      }
      nextAt = performance.now();
      const before = variant === 'refined' && !expected.path
        ? await page.evaluate(() => window.__outbox.filter((event) => event.trigger === 'result').length) : 0;
      await page.mouse.click(correct.x, correct.y);
      if (expected.path) await page.waitForURL(expected.path, { waitUntil: 'domcontentloaded', timeout: 12_000 });
      else await page.locator(expected.verify).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: expected.verifyTimeout ?? 4500 });
      receipt.verifiedProgress = true;
      if (variant === 'refined' && !expected.path) {
        await page.waitForFunction((count) => window.__outbox.filter((event) => event.trigger === 'result').length > count,
          before, { timeout: 1500 }).catch(() => {});
        const last = await page.evaluate(() => window.__outbox.findLast((event) => event.trigger === 'result'));
        receipt.localVerification = last?.verified ?? false;
        feedback = last?.feedback ?? 'The browser observed the expected next view.';
        if (receipt.localVerification) progress = feedback;
      }
      history.push(cue.instruction);
      rejected.length = 0;
      step++;
    }
    row.completed = step === task.steps.length;
  } catch (error) {
    row[initial ? 'environmentBlocker' : 'browserError'] = String(error?.message || error).split('\n')[0].slice(0, 200);
  } finally {
    row.wallMs = Math.round(performance.now() - start);
    if (recordDir && !page.isClosed()) await wait(2400);
    const video = page.video();
    await context.close();
    if (video) await video.saveAs(join(recordDir, task.id + '-' + variant + '.webm'));
  }
  return row;
}

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.FIRELENS_CHROMIUM || undefined,
    proxy: process.env.FIRELENS_PROXY ? { server: process.env.FIRELENS_PROXY, bypass: '127.0.0.1' } : undefined
  });
  const modelPage = await browser.newPage();
  const versions = refinedOnly ? ['refined'] : ['legacy', 'refined'];
  if (!fixture) {
    await modelPage.goto('http://127.0.0.1:' + server.address().port);
    const initialized = await modelPage.evaluate(async ({ config, debugToken, versions }) => {
      try {
        const api = await import('/provider.js');
        window.guides = Object.fromEntries(versions.map((version) => [
          version, api[version]({ config, debugToken, mode: 'cloud' })
        ]));
        return true;
      } catch (error) { return { error: String(error?.code || error?.name || 'unknown') }; }
    }, { config, debugToken, versions });
    if (initialized !== true) throw Error('Firebase initialization failed: ' + initialized.error);
  }
  fixtures.chromium = browser.version();
  for (const [index, task] of selected.entries()) {
    const variants = index % 2 ? [...versions].reverse() : versions;
    for (const variant of variants) {
      const row = await runCase(browser, modelPage, variant, task);
      report.push(row);
      console.log(JSON.stringify(row));
    }
    if (!fixture && report.every((row) => row.environmentBlocker || row.providerError)
      && report.filter((row) => row.providerError).length >= 2) break;
  }
  const summary = Object.fromEntries(['legacy','refined'].map((variant) => {
    const rows = report.filter((row) => row.variant === variant);
    const times = rows.flatMap((row) => row.firstCorrectCueMs === undefined ? [] : [row.firstCorrectCueMs]).sort((a,b)=>a-b);
    return [variant, {
      reachedPage: rows.filter((row)=>!row.environmentBlocker).length,
      completed: rows.filter((row)=>row.completed).length,
      intended: rows.length,
      firstCorrectCueMedianMs: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
      modelCalls: rows.reduce((sum,row)=>sum+row.modelCalls,0),
      promptCharacters: rows.reduce((sum,row)=>sum+row.promptCharacters,0),
      screenshotBytes: rows.reduce((sum,row)=>sum+row.screenshotBytes,0)
    }];
  }));
  const result = { ...fixtures, commit: process.env.FIRELENS_BUILD_COMMIT || null, summary, trials: report };
  if (process.env.FIRELENS_REPORT) await writeFile(process.env.FIRELENS_REPORT, JSON.stringify(result, null, 2)+'\n');
  console.log(JSON.stringify(summary));
} catch (error) {
  console.error('Browser evaluation setup issue:', shield(error), error?.message?.startsWith('Firebase initialization') ? error.message : '');
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.close();
}
