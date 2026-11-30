import { buildPrompt, clarificationFor, interpretCue, knownCue, retrieveContext, targetKey } from './guidance-core.js';
import { BLOCKED_SITES_KEY, isSiteBlocked, projectContext, safeText, siteFor, stateFingerprint } from './scan-policy.js';

const sessions = new Map();
const activations = new Map();
const panelUrl = chrome.runtime.getURL('popup.html');

function post(panel, message) {
  if (panel.closed) return;
  try { panel.port.postMessage(message); } catch { /* The panel closed. */ }
}

async function allowedSite(url) {
  const site = siteFor(url);
  const stored = await chrome.storage.local.get(BLOCKED_SITES_KEY);
  return site && !isSiteBlocked(site.hostname, stored[BLOCKED_SITES_KEY]) ? site : null;
}

async function send(tabId, payload) {
  try { return await chrome.tabs.sendMessage(tabId, payload, { frameId: 0 }); } catch { return null; }
}

async function prepareTab(tab) {
  const site = await allowedSite(tab.url);
  if (!tab.active || !site) return { ok: false, error: 'Firelens is unavailable on this site.' };
  const existing = activations.get(tab.id);
  if (existing?.url === tab.url && Date.now() < existing.expires) return existing.work;
  const entry = { url: tab.url, expires: Date.now() + 110_000 };
  entry.work = (async () => {
    try {
      if (!(await send(tab.id, { type: 'PING' }))?.ok) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      }
      const current = await chrome.tabs.get(tab.id);
      if (current.url !== tab.url || !current.active || !await allowedSite(current.url)) {
        return { ok: false, error: 'The page changed before it could be checked.' };
      }
      const result = await send(tab.id, { type: 'ACTIVATE_SCAN' });
      if (!result || result.url !== current.url || activations.get(tab.id) !== entry) {
        return { ok: false, error: 'Activate Firelens on the current page to check it.' };
      }
      return { ok: true, ...result };
    } catch {
      return { ok: false, error: 'Allow Firelens to access this page first.' };
    }
  })();
  activations.set(tab.id, entry);
  const result = await entry.work;
  if ((!result.ok || result.security?.challenge) && activations.get(tab.id) === entry) activations.delete(tab.id);
  return result;
}

function configureToolbar() {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
}
chrome.runtime.onInstalled.addListener(configureToolbar);
chrome.runtime.onStartup.addListener(configureToolbar);
chrome.action.onClicked.addListener((tab) => {
  // The side panel call must run inside the toolbar's user gesture.
  void chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  void prepareTab(tab).catch(() => {});
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'firelens-inference' || port.sender?.url !== panelUrl) return;
  const panel = { port, tabId: null, closed: false, pending: new Map(), starting: false };
  port.onMessage.addListener((message) => {
    if (message.type === 'RESULT') {
      panel.pending.get(message.requestId)?.(message);
    } else if (message.type === 'START' && panel.tabId === null && !panel.starting) {
      panel.starting = true;
      void start(message, panel)
        .catch(() => ({ ok: false, error: 'Could not start guidance on this page.' }))
        .then((result) => post(panel, { type: 'START_RESULT', ...result }))
        .finally(() => { panel.starting = false; });
    } else if (message.type === 'CLARIFY') {
      const session = sessions.get(panel.tabId);
      const answer = safeText(message.answer, 240);
      if (session?.panel === panel && answer) {
        session.goal = (session.goal + ' ' + answer).slice(0, 1200);
        session.step++;
        session.attempts = 0;
        schedule(session, 'clarification');
      }
    } else if (message.type === 'NEXT') {
      const session = sessions.get(panel.tabId);
      if (session?.panel === panel && session.paused) {
        session.paused = false;
        schedule(session, 'next');
      }
    }
  });
  port.onDisconnect.addListener(() => {
    panel.closed = true;
    if (sessions.get(panel.tabId)?.panel === panel) stop(panel.tabId);
  });
});

function askPanel(panel, request, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const requestId = crypto.randomUUID();
    function finish(result, error) {
      if (!panel.pending.delete(requestId)) return;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (error || result.error) reject(error || Error('Inference was unavailable.'));
      else resolve(result);
    }
    function cancel() {
      post(panel, { type: 'CANCEL', requestId });
      finish(null, signal.reason || Error('Cancelled'));
    }
    const timer = setTimeout(() => {
      post(panel, { type: 'CANCEL', requestId });
      finish(null, Error('Inference was unavailable.'));
    }, 75_000);
    panel.pending.set(requestId, (result) => finish(result));
    signal.addEventListener('abort', cancel, { once: true });
    post(panel, { type: 'GENERATE', requestId, request });
  });
}

async function saveSession(session) {
  const key = 'session_' + session.tabId;
  if (sessions.get(session.tabId) !== session) return;
  const state = { origin: session.origin, goal: session.goal, mode: session.mode, step: session.step,
    continueGuidance: session.continueGuidance, expires: session.expires };
  await chrome.storage.session.set({ [key]: state });
  if (!sessions.has(session.tabId)) await chrome.storage.session.remove(key);
}

async function start(message, panel) {
  const { tabId } = message;
  const goal = safeText(message.goal, 1200);
  if (!Number.isInteger(tabId) || !goal) return { ok: false, error: 'Enter a goal and activate the current page.' };
  if (sessions.has(tabId)) return { ok: false, error: 'Firelens is already guiding this tab.' };
  const tab = await chrome.tabs.get(tabId);
  const site = await allowedSite(tab.url);
  if (!site || !tab.active) return { ok: false, error: 'Firelens is unavailable on this site.' };
  const prepared = await prepareTab(tab);
  if (!prepared.ok || panel.closed) return prepared;
  if (sessions.has(tabId)) return { ok: false, error: 'Firelens is already guiding this tab.' };
  const mode = message.cloudApproved === true && ['adaptive', 'cloud'].includes(message.mode) ? message.mode : 'local';
  const key = 'session_' + tabId;
  const saved = (await chrome.storage.session.get(key))[key];
  const resume = saved?.origin === site.origin && saved.goal === goal && saved.mode === mode && saved.expires > Date.now();
  if (panel.closed || sessions.has(tabId)) return { ok: false, error: 'The active panel changed.' };
  panel.tabId = tabId;
  const session = { panel, tabId, origin: site.origin, goal, mode, continueGuidance: message.continueGuidance !== false,
    step: resume ? saved.step : 0, attempts: 0, expires: resume ? saved.expires : Date.now() + 30 * 60_000,
    rejected: [], feedback: '', seen: new Set(), cache: new Map(), payloads: new Set() };
  sessions.set(tabId, session);
  void saveSession(session).catch(() => {});
  schedule(session, 'initial');
  return { ok: true };
}

function stop(tabId, message = 'Guidance stopped.') {
  const session = sessions.get(tabId);
  sessions.delete(tabId);
  activations.delete(tabId);
  if (session) {
    clearTimeout(session.timer);
    session.controller?.abort();
    post(session.panel, { type: 'STOPPED', message });
  }
  void chrome.storage.session.remove('session_' + tabId).catch(() => {});
  void send(tabId, { type: 'CLEAR_OVERLAY' });
}

function pause(session, message, showOverlay = false) {
  session.paused = true;
  session.pending = null;
  clearTimeout(session.timer);
  session.controller?.abort();
  post(session.panel, { type: 'PAUSED', message });
  void send(session.tabId, showOverlay ? { type: 'SHOW_ERROR', message } : { type: 'CLEAR_OVERLAY' });
}

chrome.tabs.onRemoved.addListener((tabId) => stop(tabId));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === 'loading') activations.delete(tabId);
  const session = sessions.get(tabId);
  if (!session || (!change.url && !change.status)) return;
  if (siteFor(tab.url)?.origin !== session.origin) {
    pause(session, 'Guidance paused at a different site. Return to the approved site to continue.');
    return;
  }
  if (change.url || change.status === 'loading') {
    session.controller?.abort();
    if (change.status === 'loading') return;
  }
  if (change.status === 'complete' && !session.paused) schedule(session, 'navigation');
});

chrome.permissions.onRemoved.addListener(({ origins }) => {
  for (const origin of origins ?? []) {
    for (const [tabId, session] of sessions) {
      if (origin === session.origin + '/*') stop(tabId, 'Site access was removed.');
    }
    for (const [tabId, entry] of activations) {
      if (origin === siteFor(entry.url)?.origin + '/*') {
        activations.delete(tabId);
        void send(tabId, { type: 'CLEAR_OVERLAY' });
      }
    }
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[BLOCKED_SITES_KEY]) return;
  const entries = changes[BLOCKED_SITES_KEY].newValue;
  const tabIds = new Set([...sessions.keys(), ...activations.keys()]);
  for (const tabId of tabIds) {
    const url = sessions.get(tabId)?.origin ?? activations.get(tabId)?.url;
    if (isSiteBlocked(siteFor(url)?.hostname ?? '', entries)) stop(tabId, 'Firelens is blocked on this site.');
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url === panelUrl && Number.isInteger(message?.tabId)) {
    if (message.type === 'PREPARE_TAB') {
      chrome.tabs.get(message.tabId).then(prepareTab).then(respond, () => respond({ ok: false }));
      return true;
    }
    if (message.type === 'ACTIVATION_STATUS') {
      const entry = activations.get(message.tabId);
      if (!entry) { respond(null); return false; }
      entry.work.then(respond, () => respond(null));
      return true;
    }
  }
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId) || (sender.frameId ?? 0) !== 0) return false;
  const session = sessions.get(tabId);
  if (!session) return false;
  if (message.type === 'STOP_GUIDANCE') stop(tabId);
  if (message.type === 'GUIDANCE_DONE') {
    sessions.delete(tabId);
    activations.delete(tabId);
    clearTimeout(session.timer);
    session.controller?.abort();
    void chrome.storage.session.remove('session_' + tabId).catch(() => {});
    post(session.panel, { type: 'DONE' });
  }
  if (message.type !== 'REQUEST_ANALYSIS' || siteFor(sender.url ?? sender.tab.url)?.origin !== session.origin) return false;
  if (message.trigger === 'security') {
    pause(session, 'Complete the site verification before continuing.');
    return false;
  }
  if (message.trigger === 'result' && message.verified === true) {
    session.step++;
    session.attempts = 0;
    session.rejected = [];
    void saveSession(session).catch(() => {});
    if (!session.continueGuidance) {
      pause(session, 'Step checked. Choose Next cue when you’re ready.', true);
      return false;
    }
  }
  if (message.trigger === 'wrong-target' && typeof message.rejected === 'string') {
    session.rejected = [...new Set([...session.rejected, message.rejected.slice(0, 500)])].slice(-15);
  }
  const feedback = safeText(message.feedback, 200);
  if (feedback) session.feedback = feedback;
  if (session.paused && message.trigger !== 'manual') return false;
  session.paused = false;
  schedule(session, message.trigger);
  return false;
});

function schedule(session, trigger) {
  if (sessions.get(session.tabId) !== session) return;
  // A hidden or obsolete document invalidates pending inference immediately.
  if (trigger === 'navigation') session.controller?.abort();
  session.pending = trigger;
  if (session.controller) return;
  clearTimeout(session.timer);
  session.timer = setTimeout(() => void drain(session), trigger === 'initial' ? 0 : 130);
}

async function drain(session) {
  if (sessions.get(session.tabId) !== session || !session.pending || session.controller) return;
  const trigger = session.pending;
  session.pending = null;
  const controller = new AbortController();
  session.controller = controller;
  try {
    await analyze(session, trigger, controller.signal);
  } catch {
    if (!controller.signal.aborted && sessions.get(session.tabId) === session) {
      pause(session, 'Guidance could not finish this check. Try the next cue again.', true);
    }
  } finally {
    session.controller = null;
    if (session.pending) schedule(session, session.pending);
  }
}

async function analyze(session, trigger, signal) {
  const { tabId, panel } = session;
  if (Date.now() >= session.expires) return stop(tabId, 'This guidance session expired.');
  const tab = await chrome.tabs.get(tabId);
  const site = await allowedSite(tab.url);
  if (!tab.active || site?.origin !== session.origin) return;
  const prepared = await prepareTab(tab);
  signal.throwIfAborted();
  if (!prepared.ok) return pause(session, prepared.error);
  const context = await send(tabId, { type: 'COLLECT_CONTEXT',
    includeOrdinals: /\b\d+(?:st|nd|rd|th)\b/i.test(session.goal), reveal: trigger === 'reveal' });
  signal.throwIfAborted();
  if (!context || context.url !== tab.url || !await allowedSite(tab.url)) return;
  if (context.security?.challenge) return pause(session, 'Complete the site verification before continuing.');
  if (context.security?.sensitive && session.mode === 'cloud') {
    return pause(session, 'This page needs on-device guidance. Change the inference mode to continue.');
  }
  if (session.documentId !== context.documentId) {
    session.documentId = context.documentId;
    session.rejected = [];
    session.attempts = 0;
    session.cache.clear();
  }
  const localOnly = session.mode === 'local' || context.security?.sensitive === true;
  const candidates = retrieveContext(context, session.goal, session.rejected);
  const projected = projectContext(context, candidates, !localOnly);
  const state = stateFingerprint(projected, projected.items);
  const key = JSON.stringify([context.documentId, session.goal, session.step, state, session.rejected, localOnly]);
  const grounded = candidates.filter((item) => projected.items.some((allowed) => allowed.id === item.id));
  const cached = session.cache.get(key);
  const matches = cached?.target ? grounded.filter((item) => targetKey(item) === targetKey(cached.target) && !item.state?.disabled) : [];
  let guidance = matches.length === 1 ? { ...cached, target: matches[0] } : null;
  const retry = session.failedKey === key && ['manual', 'next'].includes(trigger) && session.attempts < 3;
  if (!guidance && session.seen.has(key) && !retry) {
    if (trigger === 'manual' || trigger === 'next') {
      return pause(session, 'The relevant page state has not changed. Try another step or change the goal.', true);
    }
    return;
  }
  if (!guidance && (session.seen.size >= 80 || session.attempts >= 3)) {
    return pause(session, 'The page is still unresolved. Change the goal or start a new session.', true);
  }
  session.seen.add(key);
  const busy = grounded[0]?.state?.busy ? grounded[0] : null;
  guidance ||= busy ? { action: 'wait', target: busy, instruction: 'Waiting for the related part of the page…',
    expected: { kind: 'none', label: '' } } : clarificationFor(session.goal, { items: grounded }) || knownCue(session.goal, grounded);
  if (!guidance) {
    const goal = safeText(session.goal, 400, !localOnly);
    if (!goal) return pause(session, 'Describe the task without including personal details.', true);
    const prompt = buildPrompt({ goal, context: projected, candidates: projected.items,
      feedback: safeText(session.feedback, 180, !localOnly) });
    const payloadKey = JSON.stringify([context.documentId, session.step, localOnly, prompt]);
    if (session.payloads.has(payloadKey) && !retry) return pause(session, 'No new context is available for another cue.', true);
    session.payloads.add(payloadKey);
    await send(tabId, { type: 'SHOW_LOADING', stepCount: session.step });
    if (!await allowedSite(tab.url)) return;
    const boundary = await send(tabId, { type: 'CHECK_SCAN', documentId: context.documentId, revision: context.revision });
    if (!boundary?.ok || boundary.security.challenge || (boundary.security.sensitive && !localOnly)) {
      return pause(session, 'The page changed while checking it. Review this page before continuing.');
    }
    signal.throwIfAborted();
    session.attempts++;
    try {
      const response = await askPanel(panel, { prompt, localOnly }, signal);
      guidance = interpretCue(response.text, grounded);
      session.failedKey = null;
    } catch (error) {
      if (!signal.aborted) session.failedKey = key;
      throw error;
    }
  }
  signal.throwIfAborted();
  const latest = await chrome.tabs.get(tabId);
  if (!latest.active || latest.url !== tab.url || sessions.get(tabId) !== session || !await allowedSite(latest.url)) return;
  const rendered = await send(tabId, {
    type: 'RENDER_GUIDANCE', guidance, documentId: context.documentId, revision: context.revision
  });
  if (!rendered?.ok || signal.aborted) {
    if (rendered?.targetLost) schedule(session, 'target-lost');
    return;
  }
  if (guidance.target && guidance.action === 'click') session.cache.set(key, guidance);
  post(panel, { type: 'CUE', action: guidance.action, instruction: guidance.instruction });
}
