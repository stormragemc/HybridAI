import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { knownCue } from '../root/guidance-core.js';
import { advanceMicroPlan, createMicroPlan, extractMicroPlan, system1ACue } from '../root/system1.js';

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

// Build realistic 50-item DOM snapshot (practice form + surrounding nav/footer noise)
function realisticPage(coreItems, extraCount = 45) {
  const noise = Array.from({ length: extraCount }, (_, i) => ({
    id: 100 + i,
    scope: 10 + (i % 4),
    section: i % 2 === 0 ? 'Navigation' : 'Footer',
    role: i % 3 === 0 ? 'button' : 'link',
    label: `Portal link ${i + 1}`,
    position: i < 15 ? 'visible' : 'below',
    distance: i < 15 ? 0 : (i - 14) * 90,
    state: {}
  }));
  return {
    documentId: 'doc-bench',
    url: 'https://example.test/app',
    dialogCount: 0,
    statuses: [],
    items: [...coreItems, ...noise]
  };
}

const formItems = (overrides = {}) => [
  {
    id: 1, scope: 1, section: 'Business registration', role: 'textbox', label: 'Legal business name',
    fieldType: 'text', fieldHint: 'Enter the full legal business name.', position: 'visible', distance: 0,
    state: { required: true, filled: false, invalid: true, disabled: false, ...(overrides.f1 ?? {}) }
  },
  {
    id: 2, scope: 1, section: 'Business registration', role: 'textbox', label: 'Contact email',
    fieldType: 'email', fieldHint: 'Use the correspondence email address.', position: 'visible', distance: 0,
    state: { required: true, filled: false, invalid: true, disabled: false, ...(overrides.f2 ?? {}) }
  },
  {
    id: 3, scope: 1, section: 'Business registration', role: 'button', label: 'Submit registration',
    position: 'visible', distance: 0,
    state: { disabled: overrides.submitDisabled ?? true }
  }
];

// =========================================================================
// SUITE 1: Warmed Decision-Latency Micro-Benchmark (N=500, 50-control DOM)
// =========================================================================
function runMicroBenchmark() {
  const ctxForm = realisticPage(formItems());
  const ctxIkea = realisticPage([
    { id: 10, scope: 2, section: 'Header', role: 'button', label: 'Track order', position: 'visible', distance: 0, state: {} },
    { id: 11, scope: 2, section: 'Header', role: 'link', label: 'Shopping bag', position: 'visible', distance: 0, state: {} },
    { id: 12, scope: 2, section: 'Header', role: 'link', label: 'Customer service', position: 'visible', distance: 0, state: {} }
  ]);
  const plan = createMicroPlan(
    extractMicroPlan([{ action: 'click', target_element_id: 2 }, { action: 'click', target_element_id: 3 }], ctxForm.items, 1),
    ctxForm
  );
  const ctxFormStep2 = realisticPage(formItems({ f1: { filled: true, invalid: false } }));

  const measure = (fn, warmup = 50, runs = 500) => {
    for (let i = 0; i < warmup; i++) fn();
    const times = [];
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      fn();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return {
      p50Ms: Number(percentile(times, 0.5).toFixed(4)),
      p95Ms: Number(percentile(times, 0.95).toFixed(4)),
      maxMs: Number(times[times.length - 1].toFixed(4))
    };
  };

  return {
    domControlsPerSnapshot: ctxForm.items.length,
    iterations: 500,
    baselineKnownCue: measure(() => knownCue('Click Submit registration button', ctxForm.items)),
    system1A_formBlocker: measure(() => system1ACue('Complete the sample business registration form.', ctxForm, {})),
    system1A_lexicalMatch: measure(() => system1ACue('Track my order', ctxIkea, {})),
    system1A_abstention: measure(() => system1ACue('Find a cheap wooden desk under $200', ctxIkea, {})),
    system1B_microPlanAdvance: measure(() => advanceMicroPlan(plan, ctxFormStep2, { editedFields: new Set([1]), trigger: 'result' }))
  };
}

// =========================================================================
// SUITE 2: Precision, Recall & Abstention Safety Matrix (20 Labeled Cases)
// =========================================================================
function runSafetyMatrix() {
  const positives = [
    { name: 'Practice form Step 1 (disabled submit)', goal: 'Complete the sample business registration form.', ctx: realisticPage(formItems()), opts: {}, expectedId: 1 },
    { name: 'Practice form proactive Show me (blank goal)', goal: '', ctx: realisticPage(formItems()), opts: { proactiveFormFocus: true }, expectedId: 1 },
    { name: 'Practice form Step 2 (sequential after Field 1)', goal: 'Complete the sample business registration form.', ctx: realisticPage(formItems({ f1: { filled: true, invalid: false } })), opts: { editedFields: new Set([1]) }, expectedId: 2 },
    { name: 'Practice form Step 3 (enabled submit)', goal: 'Complete the sample business registration form.', ctx: realisticPage(formItems({ f1: { filled: true, invalid: false }, f2: { filled: true, invalid: false }, submitDisabled: false })), opts: { editedFields: new Set([1, 2]) }, expectedId: 3 },
    { name: 'Practice form invalid email retry', goal: 'Submit registration', ctx: realisticPage(formItems({ f1: { filled: true, invalid: false }, f2: { filled: true, invalid: true } })), opts: { editedFields: new Set([1, 2]) }, expectedId: 2 },
    { name: 'IKEA aria-label Track order', goal: 'Track my order', ctx: realisticPage([{ id: 10, scope: 2, section: 'Header', role: 'button', label: 'Track order', position: 'visible', distance: 0, state: {} }, { id: 11, scope: 2, section: 'Header', role: 'link', label: 'Shopping bag', position: 'visible', distance: 0, state: {} }]), opts: {}, expectedId: 10 },
    { name: 'IRCC Processing times link', goal: 'Check my visa processing time', ctx: realisticPage([{ id: 20, scope: 2, section: 'Most requested', role: 'link', label: 'Processing times', position: 'visible', distance: 0, state: {} }, { id: 21, scope: 2, section: 'Services', role: 'link', label: 'Visit Canada', position: 'visible', distance: 0, state: {} }]), opts: {}, expectedId: 20 },
    { name: 'Google Settings exact label', goal: 'Open Settings', ctx: realisticPage([{ id: 30, scope: 2, section: 'Footer', role: 'button', label: 'Settings', position: 'visible', distance: 0, state: {} }, { id: 31, scope: 2, section: 'Footer', role: 'link', label: 'Privacy', position: 'visible', distance: 0, state: {} }]), opts: {}, expectedId: 30 },
    { name: 'GitHub Sign in exact label', goal: 'Sign in', ctx: realisticPage([{ id: 40, scope: 2, section: 'Header', role: 'link', label: 'Sign in', position: 'visible', distance: 0, state: {} }, { id: 41, scope: 2, section: 'Header', role: 'link', label: 'Sign up', position: 'visible', distance: 0, state: {} }]), opts: {}, expectedId: 40 },
    { name: 'IKEA Customer service multi-term', goal: 'Open customer service', ctx: realisticPage([{ id: 50, scope: 2, section: 'Header', role: 'link', label: 'Customer service', position: 'visible', distance: 0, state: {} }, { id: 51, scope: 2, section: 'Header', role: 'link', label: 'Track order', position: 'visible', distance: 0, state: {} }]), opts: {}, expectedId: 50 }
  ];

  const hardNegatives = [
    { name: 'Exploratory price query (IKEA)', goal: 'Find a cheap wooden desk under $200', ctx: realisticPage([{ id: 1, role: 'link', label: 'Desks & computer desks', position: 'visible', state: {} }, { id: 2, role: 'link', label: 'LAGKAPTEN Desk', position: 'visible', state: {} }]), opts: {} },
    { name: 'Ambiguous competing visas (IRCC)', goal: 'Apply for visa', ctx: realisticPage([{ id: 1, role: 'link', label: 'Apply for visitor visa', position: 'visible', state: {} }, { id: 2, role: 'link', label: 'Apply for student visa', position: 'visible', state: {} }]), opts: {} },
    { name: 'YouTube multi-hop transcript behind ...more', goal: 'Open the transcript', ctx: realisticPage([{ id: 1, role: 'button', label: '...more', position: 'visible', state: { expanded: 'false' } }, { id: 2, role: 'button', label: 'Share', position: 'visible', state: {} }]), opts: {} },
    { name: 'Single-word partial match (Show transcript)', goal: 'Open the transcript', ctx: realisticPage([{ id: 5, role: 'button', label: 'Show transcript', position: 'visible', state: {} }]), opts: {} },
    { name: 'Multi-clause workflow (IRCC)', goal: 'Check eligibility and apply for a visitor visa', ctx: realisticPage([{ id: 1, role: 'link', label: 'Check eligibility', position: 'visible', state: {} }, { id: 2, role: 'link', label: 'Apply for visitor visa', position: 'visible', state: {} }]), opts: {} },
    { name: 'Competing two forms on one page', goal: 'Complete the form', ctx: realisticPage([
      { id: 1, scope: 1, section: 'Form A', role: 'textbox', label: 'Email', fieldType: 'email', position: 'visible', state: { required: true, filled: false, invalid: true } },
      { id: 2, scope: 2, section: 'Form B', role: 'textbox', label: 'Email', fieldType: 'email', position: 'visible', state: { required: true, filled: false, invalid: true } }
    ]), opts: {} },
    { name: 'Disabled target link/button', goal: 'Track my order', ctx: realisticPage([{ id: 10, role: 'button', label: 'Track order', position: 'visible', state: { disabled: true } }]), opts: {} },
    { name: 'Previously rejected target (Wrong target)', goal: 'Track my order', ctx: realisticPage([{ id: 10, scope: 2, section: 'Header', role: 'button', label: 'Track order', position: 'visible', state: {} }]), opts: { rejected: [JSON.stringify(['button', 'Track order', 'Header', null])] } },
    { name: 'Bypassed after friction spike', goal: 'Complete the sample business registration form.', ctx: realisticPage(formItems()), opts: { bypassSystem1: true } },
    { name: 'Open-ended summary query', goal: 'Summarize this page for me', ctx: realisticPage([{ id: 1, role: 'link', label: 'Summary', position: 'visible', state: {} }]), opts: {} }
  ];

  let tp = 0, fn = 0, fp = 0, tn = 0;
  let baselineKnownCueHits = 0;
  const failures = [];

  for (const c of positives) {
    if (knownCue(c.goal, c.ctx.items)) baselineKnownCueHits++;
    const res = system1ACue(c.goal, c.ctx, c.opts);
    if (res && res.cue.target?.id === c.expectedId) tp++;
    else {
      fn++;
      failures.push({ type: 'FN', name: c.name, got: res?.cue?.target?.id ?? null });
    }
  }
  for (const c of hardNegatives) {
    const res = system1ACue(c.goal, c.ctx, c.opts);
    if (!res) tn++;
    else {
      fp++;
      failures.push({ type: 'FP', name: c.name, strategy: res.strategy, got: res.cue.target?.label });
    }
  }

  return {
    totalCases: positives.length + hardNegatives.length,
    baselineKnownCueHitsOnPositives: `${baselineKnownCueHits}/${positives.length}`,
    truePositives: tp,
    falseNegatives: fn,
    trueNegatives: tn,
    falsePositives: fp,
    precision: tp + fp ? Number((tp / (tp + fp)).toFixed(4)) : 1,
    recall: tp + fn ? Number((tp / (tp + fn)).toFixed(4)) : 1,
    abstentionAccuracyOnHardNegatives: Number((tn / hardNegatives.length).toFixed(4)),
    failures
  };
}

// =========================================================================
// SUITE 3: Paired Multi-Step Flow Simulation on Bundled background.js
// (Compares Baseline Replan-Every-Step vs System 1A + System 1B)
// =========================================================================
async function runBackgroundFlowSim() {
  const bundle = await build({ entryPoints: ['root/background.js'], bundle: true, write: false, format: 'iife' });

  async function simScenario({ name, url, goal, steps, system2Responses }) {
    const chromeEvent = () => {
      const listeners = [];
      return { addListener(fn) { listeners.push(fn); }, dispatch(...a) { listeners.forEach((fn) => fn(...a)); } };
    };
    const runtime = { onConnect: chromeEvent(), onMessage: chromeEvent(), onInstalled: chromeEvent(), onStartup: chromeEvent(), getURL: (n) => 'chrome-extension://sim/' + n };
    const tab = { id: 1, windowId: 1, url, active: true };
    const store = {};
    let stepIdx = 0;
    let llmCalls = 0;
    const cueSources = [];
    const cueTargets = [];
    let waitCue = Promise.withResolvers();

    const chrome = {
      runtime,
      storage: { onChanged: chromeEvent(), local: { async get() { return { firelensBlockedSites: [] }; } }, session: {
        async get(k) { return { [k]: store[k] }; }, async set(e) { Object.assign(store, e); }, async remove(k) { delete store[k]; }
      } },
      sidePanel: { async setPanelBehavior() {}, async open() {} },
      action: { onClicked: chromeEvent() },
      permissions: { onRemoved: chromeEvent() },
      tabs: {
        onRemoved: chromeEvent(), onUpdated: chromeEvent(), onActivated: chromeEvent(),
        async get() { return tab; }, async query() { return [tab]; },
        async sendMessage(_id, msg) {
          if (msg.type === 'PING') return { ok: true };
          if (msg.type === 'ACTIVATE_SCAN') return { url, scan: 'big', security: { sensitive: false } };
          if (msg.type === 'FRICTION_MONITOR') return { ok: true };
          if (msg.type === 'CHECK_SCAN') return { ok: true, security: { sensitive: false, challenge: false } };
          if (msg.type === 'COLLECT_CONTEXT') return { ...steps[stepIdx].context, url, revision: stepIdx, documentId: 'doc1', security: { sensitive: false, challenge: false } };
          if (msg.type === 'RENDER_GUIDANCE') return { ok: true };
          return { ok: true };
        }
      }
    };

    const port = {
      name: 'firelens-inference', sender: { url: runtime.getURL('popup.html') },
      onMessage: chromeEvent(), onDisconnect: chromeEvent(),
      postMessage(msg) {
        if (msg.type === 'GENERATE') {
          const reply = system2Responses[llmCalls] ?? system2Responses[system2Responses.length - 1];
          llmCalls++;
          this.onMessage.dispatch({ type: 'RESULT', requestId: msg.requestId, inferenceSource: 'on_device', text: JSON.stringify(reply) });
        }
        if (msg.type === 'CUE') {
          cueSources.push(msg.source);
          cueTargets.push(msg.instruction);
          waitCue.resolve(msg);
        }
      }
    };

    runInNewContext(bundle.outputFiles[0].text, {
      chrome, crypto, DOMException, AbortController, Date, URL, setTimeout, clearTimeout,
      console: { debug() {} }, fetch: async () => { throw new Error('no fetch'); }
    });

    runtime.onConnect.dispatch(port);
    port.onMessage.dispatch({ type: 'START', tabId: 1, goal, mode: 'local', cloudApproved: false, continueGuidance: true });
    await waitCue.promise;

    for (let i = 1; i < steps.length; i++) {
      stepIdx = i;
      waitCue = Promise.withResolvers();
      runtime.onMessage.dispatch({
        type: 'REQUEST_ANALYSIS', trigger: 'result', verified: true,
        editedField: steps[i].editedField ?? null, feedback: steps[i].feedback ?? 'Step completed.'
      }, { tab, url, frameId: 0 });
      await waitCue.promise;
    }

    port.onDisconnect.dispatch();
    const baselineCalls = steps.length; // main branch replans via System 2 on every step
    const publishedCueMs = 960; // Firelens README verified first-cue latency (0.96 s)
    const s1StepMs = 15;
    return {
      scenario: name,
      steps: steps.length,
      baselineLlmCalls: baselineCalls,
      system1LlmCalls: llmCalls,
      llmCallsSavedPct: Math.round(((baselineCalls - llmCalls) / baselineCalls) * 100),
      estBaselineWaitMs: baselineCalls * publishedCueMs,
      estSystem1WaitMs: llmCalls * publishedCueMs + (steps.length - llmCalls) * s1StepMs,
      cueSources,
      cueTargets
    };
  }

  // Scenario A: 3-step Business Registration Form (System 1A handles all 3 steps -> 0 LLM calls)
  const scenForm = await simScenario({
    name: '3-step Business Registration Form (System 1A)',
    url: 'https://firelens-practice.vercel.app/',
    goal: 'Complete the sample business registration form.',
    steps: [
      { context: realisticPage(formItems()) },
      { context: realisticPage(formItems({ f1: { filled: true, invalid: false } })), editedField: 1 },
      { context: realisticPage(formItems({ f1: { filled: true, invalid: false }, f2: { filled: true, invalid: false }, submitDisabled: false })), editedField: 2 }
    ],
    system2Responses: [{ action: 'click', target_element_id: 1, scroll_direction: 'none', instruction: '', reason: '', field_help: '', expected_outcome: 'none', outcome_label: '' }]
  });

  // Scenario B: 3-step Non-required Custom Preferences Panel (System 2 emits micro-plan -> System 1B executes steps 2 & 3)
  const prefsItems = [
    { id: 1, scope: 1, section: 'Account preferences', role: 'checkbox', label: 'Weekly digest', position: 'visible', distance: 0, state: { checked: 'false' } },
    { id: 2, scope: 1, section: 'Account preferences', role: 'checkbox', label: 'Security alerts', position: 'visible', distance: 0, state: { checked: 'false' } },
    { id: 3, scope: 1, section: 'Account preferences', role: 'button', label: 'Update settings', position: 'visible', distance: 0, state: { disabled: false } }
  ];
  const scenMicroPlan = await simScenario({
    name: '3-step Optional Preferences Flow (System 1B Micro-Plan)',
    url: 'https://portal.test/preferences',
    goal: 'Turn on notifications and save my account preferences',
    steps: [
      { context: realisticPage(prefsItems) },
      { context: realisticPage([{ ...prefsItems[0], state: { checked: 'true' } }, prefsItems[1], prefsItems[2]]) },
      { context: realisticPage([{ ...prefsItems[0], state: { checked: 'true' } }, { ...prefsItems[1], state: { checked: 'true' } }, prefsItems[2]]) }
    ],
    system2Responses: [{
      action: 'click', target_element_id: 1, scroll_direction: 'none', instruction: 'Select Weekly digest',
      reason: 'Enable digest', field_help: '', expected_outcome: 'activated', outcome_label: '',
      next_steps: [
        { action: 'click', target_element_id: 2, expected_outcome: 'activated' },
        { action: 'click', target_element_id: 3, expected_outcome: 'appears', outcome_label: 'Saved' }
      ]
    }]
  });

  // Scenario C: Trap 2 Divergence — Unexpected Modal pops up after Step 1 (must invalidate System 1B & wake System 2!)
  const modalItem = { id: 99, scope: 9, section: 'Confirm dialog', role: 'button', label: 'Confirm preference change', position: 'visible', distance: 0, state: {} };
  const scenDiverge = await simScenario({
    name: 'Trap 2 Divergence: Unexpected Modal Mid-Micro-Plan',
    url: 'https://portal.test/preferences',
    goal: 'Turn on notifications and save my account preferences',
    steps: [
      { context: realisticPage(prefsItems) },
      { context: { ...realisticPage([modalItem, ...prefsItems]), dialogCount: 1 } }
    ],
    system2Responses: [
      {
        action: 'click', target_element_id: 1, scroll_direction: 'none', instruction: 'Select Weekly digest',
        reason: 'Enable digest', field_help: '', expected_outcome: 'activated', outcome_label: '',
        next_steps: [{ action: 'click', target_element_id: 2 }]
      },
      {
        action: 'click', target_element_id: 99, scroll_direction: 'none', instruction: 'Select Confirm preference change',
        reason: 'Unexpected confirmation dialog opened', field_help: '', expected_outcome: 'none', outcome_label: ''
      }
    ]
  });

  // Scenario D: Multi-hop YouTube Transcript (System 1A MUST abstain; System 2 handles both hops cleanly)
  const scenYoutube = await simScenario({
    name: '2-step YouTube Multi-Hop (Trap 1 Abstention -> System 2)',
    url: 'https://www.youtube.com/watch?v=demo',
    goal: 'Open the transcript',
    steps: [
      { context: realisticPage([{ id: 1, scope: 1, section: 'Description', role: 'button', label: '...more', position: 'visible', distance: 0, state: { expanded: 'false' } }]) },
      { context: realisticPage([{ id: 2, scope: 1, section: 'Description', role: 'button', label: 'Show transcript', position: 'visible', distance: 0, state: {} }]) }
    ],
    system2Responses: [
      { action: 'click', target_element_id: 1, scroll_direction: 'none', instruction: 'Select ...more', reason: 'Expand description', field_help: '', expected_outcome: 'expanded', outcome_label: '' },
      { action: 'click', target_element_id: 2, scroll_direction: 'none', instruction: 'Select Show transcript', reason: 'Open transcript', field_help: '', expected_outcome: 'appears', outcome_label: 'Transcript' }
    ]
  });

  return [scenForm, scenMicroPlan, scenDiverge, scenYoutube];
}

// =========================================================================
// SUITE 4: Live Chromium E2E Benchmark on https://firelens-practice.vercel.app/
// =========================================================================
async function runLiveBrowserBenchmark() {
  const extDir = await mkdtemp(join(tmpdir(), 'firelens-s1-bench-'));
  const profDir = await mkdtemp(join(tmpdir(), 'firelens-s1-prof-'));
  let context;
  try {
    await cp(resolve('dist'), extDir, { recursive: true });
    const mfPath = join(extDir, 'manifest.json');
    const mf = JSON.parse(await readFile(mfPath, 'utf8'));
    mf.host_permissions = Array.from(new Set([...(mf.host_permissions || []), 'https://*/*']));
    await writeFile(mfPath, JSON.stringify(mf));

    context = await chromium.launchPersistentContext(profDir, {
      channel: 'chromium',
      executablePath: process.env.FIRELENS_CHROMIUM || undefined,
      viewport: { width: 1280, height: 800 },
      args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--no-sandbox']
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(worker.url()).hostname;
    const site = context.pages()[0] || await context.newPage();
    await site.goto('https://firelens-practice.vercel.app/', { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await site.getByRole('heading', { name: 'Business registration', exact: true }).waitFor({ timeout: 10_000 });

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/popup.html`);
    await site.bringToFront();
    await panel.reload();
    await panel.getByRole('button', { name: 'Enable on this page' }).click();
    await panel.getByText('Page checked locally.').waitFor({ timeout: 8_000 });
    await panel.getByLabel('Continue guidance throughout').check();
    // Explicitly choose On-device only (no Nano, no Cloud!) so System 1A handles the entire 3-step form locally.
    await panel.getByRole('button', { name: 'Settings' }).click();
    await panel.getByLabel('Inference mode').selectOption('local');
    await panel.getByRole('button', { name: 'Settings' }).click();
    const overlay = site.locator('#gemini-visual-guide-host');
    const highlight = overlay.locator('#highlightBox');
    const stepMetrics = [];

    // Step 1
    const t1 = performance.now();
    await panel.getByRole('button', { name: 'Start guidance' }).click();
    await Promise.race([
      highlight.waitFor({ state: 'visible', timeout: 8_000 }),
      panel.locator('#errorMsg:visible').waitFor({ timeout: 8_000 }).then(async () => {
        throw Error('Panel error: ' + (await panel.locator('#errorMsg').textContent()));
      })
    ]);
    const step1Ms = Math.round(performance.now() - t1);
    const badge1 = (await panel.locator('#sourceBadge').textContent())?.trim();
    const bubble1 = (await overlay.locator('#fieldBubbleText').textContent())?.trim();
    const rect1 = await highlight.boundingBox();
    stepMetrics.push({ step: 1, target: 'Legal business name', ms: step1Ms, badge: badge1, fieldBubble: bubble1 });

    // Fill Step 1 -> measure Step 2 instant transition
    await site.mouse.click(rect1.x + rect1.width / 2, rect1.y + rect1.height / 2);
    await site.keyboard.type('Apex Innovations LLC');
    const t2 = performance.now();
    await site.keyboard.press('Tab');
    await panel.getByRole('heading', { name: /Contact email/i }).waitFor({ timeout: 8_000 });
    await highlight.waitFor({ state: 'visible', timeout: 8_000 });
    const step2Ms = Math.round(performance.now() - t2);
    const badge2 = (await panel.locator('#sourceBadge').textContent())?.trim();
    const rect2 = await highlight.boundingBox();
    stepMetrics.push({ step: 2, target: 'Contact email', ms: step2Ms, badge: badge2 });

    // Fill Step 2 -> measure Step 3 instant transition to enabled Submit registration
    await site.mouse.click(rect2.x + rect2.width / 2, rect2.y + rect2.height / 2);
    await site.keyboard.type('contact@example.com');
    const t3 = performance.now();
    await site.keyboard.press('Tab');
    await panel.getByRole('heading', { name: /Submit registration/i }).waitFor({ timeout: 8_000 });
    await highlight.waitFor({ state: 'visible', timeout: 8_000 });
    const step3Ms = Math.round(performance.now() - t3);
    const badge3 = (await panel.locator('#sourceBadge').textContent())?.trim();
    const rect3 = await highlight.boundingBox();
    stepMetrics.push({ step: 3, target: 'Submit registration', ms: step3Ms, badge: badge3 });

    // Click Submit registration & verify Registration complete
    await site.mouse.click(rect3.x + rect3.width / 2, rect3.y + rect3.height / 2);
    await site.getByRole('heading', { name: 'Registration complete' }).waitFor({ timeout: 10_000 });
    const modelCalls = (await panel.locator('#callCount').textContent())?.trim();
    const bigScans = (await panel.locator('#bigCount').textContent())?.trim();
    const smallScans = (await panel.locator('#smallCount').textContent())?.trim();

    return {
      url: 'https://firelens-practice.vercel.app/',
      mode: 'On-device only (no Gemini Nano, no Cloud)',
      completed: true,
      modelCalls: Number(modelCalls),
      bigScans: Number(bigScans),
      smallScans: Number(smallScans),
      totalCueLatencyMs: step1Ms + step2Ms + step3Ms,
      steps: stepMetrics
    };
  } finally {
    await context?.close().catch(() => {});
    await rm(extDir, { recursive: true, force: true }).catch(() => {});
    await rm(profDir, { recursive: true, force: true }).catch(() => {});
  }
}

const results = {
  suite1_microLatency: runMicroBenchmark(),
  suite2_precisionAndAbstention: runSafetyMatrix(),
  suite3_pairedFlows: await runBackgroundFlowSim(),
  suite4_liveChromiumE2E: await runLiveBrowserBenchmark()
};

console.log(JSON.stringify(results, null, 2));
assert.equal(results.suite2_precisionAndAbstention.falsePositives, 0, 'Must have 0 false positives');
assert.equal(results.suite2_precisionAndAbstention.abstentionAccuracyOnHardNegatives, 1, 'Must abstain on 100% of hard negatives');
assert.equal(results.suite4_liveChromiumE2E.completed, true, 'Live Chromium E2E must complete');
assert.equal(results.suite4_liveChromiumE2E.modelCalls, 0, 'Live Chromium E2E must use 0 LLM calls');
