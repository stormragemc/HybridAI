import { buildPrompt, clarificationFor, compactContext, interpretCue, knownCue, retrieveContext, targetKey } from './guidance-core.js';
import { advanceMicroPlan, createMicroPlan, system1ACue } from './system1.js';
import { BLOCKED_SITES_KEY, isSiteBlocked, projectContext, safeText, siteFor, stateFingerprint } from './scan-policy.js';

import { CUE_WINDOW_MS, RECOVERY_WINDOW_MS, RECOVERY_OFFER_MS, chooseFrictionRoute } from './friction-routing.js';

const sessions = new Map();
const monitors = new Map();
const offers = new Map();
const optIn = new Map();
const activeTabEpoch = new Map();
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

function stopMonitor(tabId) {
  if (!monitors.delete(tabId)) return;
  void send(tabId, { type: 'FRICTION_MONITOR', mode: 'stop' });
}

async function monitor(tabId, origin, mode, duration) {
  const record = { id: crypto.randomUUID(), origin, mode, until: Date.now() + duration };
  monitors.set(tabId, record);
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active || tab.url == null || (await allowedSite(tab.url))?.origin !== origin) throw Error('Site access changed.');
    const prepared = await prepareTab(tab);
    if (!prepared.ok || prepared.security?.challenge || monitors.get(tabId) !== record) throw Error('The page needs verification.');
    let result = await send(tabId, { type: 'FRICTION_MONITOR', id: record.id, mode, duration });
    if (!result && monitors.get(tabId) === record) {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['detector.js'] });
      if (monitors.get(tabId) === record) {
        result = await send(tabId, { type: 'FRICTION_MONITOR', id: record.id, mode, duration });
      }
    }
    if (!result?.ok || monitors.get(tabId) !== record) throw Error('Local monitoring is unavailable.');
    return true;
  } catch {
    if (monitors.get(tabId) === record) monitors.delete(tabId);
    return false;
  }
}

function dropOffer(tabId) {
  if (offers.delete(tabId)) void send(tabId, { type: 'HIDE_OFFER' });
}

async function offerHelp(tabId, origin, kind) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || (await allowedSite(tab.url))?.origin !== origin || offers.has(tabId)) return;
  const session = sessions.get(tabId);
  if (kind === 'recovery') {
    if (!session?.done || session.recoveryOffered || Date.now() >= session.doneUntil) return;
    session.recoveryOffered = true;
    clearTimeout(session.doneTimer);
    session.doneTimer = setTimeout(() => stop(tabId, 'Guidance completed.'), RECOVERY_OFFER_MS);
    post(session.panel, { type: 'RECOVERY_OFFER' });
  } else if (session || !optIn.get(tabId)?.enabled) return;
  const entry = { kind, origin, id: crypto.randomUUID() };
  offers.set(tabId, entry);
  stopMonitor(tabId);
  await send(tabId, { type: 'SHOW_OFFER', kind, id: entry.id });
}

function finishTask(session) {
  if (session.done) return;
  session.done = true;
  session.doneUntil = Date.now() + RECOVERY_WINDOW_MS;
  session.pending = null;
  clearTimeout(session.timer);
  session.controller?.abort();
  void chrome.storage.session.remove('session_' + session.tabId).catch(() => {});
  void send(session.tabId, { type: 'CLEAR_OVERLAY' });
  post(session.panel, { type: 'DONE', steps: session.step });
  void monitor(session.tabId, session.origin, 'recovery', RECOVERY_WINDOW_MS);
  session.doneTimer = setTimeout(() => {
    if (sessions.get(session.tabId) === session && session.done && !session.recoveryOffered) {
      stop(session.tabId, 'Guidance completed.');
    }
  }, RECOVERY_WINDOW_MS + 120);
}

function resumeTask(session) {
  if (!session.done || !session.recoveryOffered || !offers.has(session.tabId)) return;
  dropOffer(session.tabId);
  stopMonitor(session.tabId);
  clearTimeout(session.doneTimer);
  session.done = false;
  session.paused = false;
  session.attempts = 0;
  session.step++;
  session.rejected = [];
  session.lastCue = null;
  session.feedback = 'The user chose to resume. Recheck the current page before suggesting completion.';
  post(session.panel, { type: 'RESUMED' });
  schedule(session, 'resume');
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
    } else if (message.type === 'RESUME_RECOVERY') {
      const session = sessions.get(panel.tabId);
      if (session?.panel === panel) resumeTask(session);
    } else if (message.type === 'DISMISS_RECOVERY') {
      const session = sessions.get(panel.tabId);
      if (session?.panel === panel && session.done) stop(panel.tabId, 'Guidance completed.');
    } else if (message.type === 'CLARIFY') {
      const session = sessions.get(panel.tabId);
      const answer = safeText(message.answer, 240);
      if (session?.panel === panel && !session.done && answer) {
        session.goal = (session.goal + ' ' + answer).slice(0, 1200);
        session.step++;
        session.attempts = 0;
        schedule(session, 'clarification');
      }
    } else if (message.type === 'NEXT') {
      const session = sessions.get(panel.tabId);
      if (session?.panel === panel && !session.done && session.paused) {
        void chrome.tabs.get(session.tabId).then((tab) => {
          if (sessions.get(session.tabId) !== session || session.done) return;
          if (!tab.active || siteFor(tab.url)?.origin !== session.origin) {
            pause(session, 'Return to the approved site before requesting another cue.');
            return;
          }
          session.paused = false;
          schedule(session, 'next');
        }).catch(() => {});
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
  const preference = optIn.get(tabId);
  if (preference) delete preference.helpRequestedUrl;
  panel.tabId = tabId;
  dropOffer(tabId);
  stopMonitor(tabId);
  const session = { panel, tabId, origin: site.origin, goal, mode, allowVisual: message.allowVisual === true,
    proactiveFormFocus: message.proactiveFormFocus === true, microPlan: null, bypassSystem1Step: null, submittedForm: false,
    visits: [tab.url], scans: { big: prepared.scan === 'big' ? 1 : 0, small: 0 }, calls: 0, continueGuidance: message.continueGuidance !== false,
    step: resume ? saved.step : 0, attempts: 0, expires: resume ? saved.expires : Date.now() + 30 * 60_000,
    rejected: [], editedFields: new Set(), feedback: '', seen: new Set(), cache: new Map(), payloads: new Set() };
  sessions.set(tabId, session);
  void saveSession(session).catch(() => {});
  schedule(session, 'initial');
  return { ok: true };
}

function stop(tabId, message = 'Guidance stopped.') {
  const session = sessions.get(tabId);
  sessions.delete(tabId);
  activations.delete(tabId);
  stopMonitor(tabId);
  dropOffer(tabId);
  if (session) {
    clearTimeout(session.doneTimer);
    clearTimeout(session.timer);
    session.controller?.abort();
    post(session.panel, { type: 'STOPPED', message });
  }
  void chrome.storage.session.remove('session_' + tabId).catch(() => {});
  void send(tabId, { type: 'CLEAR_OVERLAY' });
}

function pause(session, message, showOverlay = false) {
  stopMonitor(session.tabId);
  session.paused = true;
  session.pending = null;
  clearTimeout(session.timer);
  session.controller?.abort();
  post(session.panel, { type: 'PAUSED', message });
  void send(session.tabId, showOverlay ? { type: 'SHOW_ERROR', message } : { type: 'CLEAR_OVERLAY' });
}

chrome.tabs.onActivated?.addListener(({ windowId }) => {
  activeTabEpoch.set(windowId, (activeTabEpoch.get(windowId) ?? 0) + 1);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  optIn.delete(tabId);
  stop(tabId);
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === 'loading') {
    activations.delete(tabId);
    stopMonitor(tabId);
    if (offers.get(tabId)?.kind !== 'recovery') dropOffer(tabId);
    const preference = optIn.get(tabId);
    if (preference) delete preference.helpRequestedUrl;
  }
  const origin = siteFor(tab.url)?.origin;
  const preference = optIn.get(tabId);
  if (preference && preference.origin !== origin) optIn.delete(tabId);
  const session = sessions.get(tabId);
  if (!session) {
    if (preference?.enabled && preference.origin === origin && !preference.dismissed && change.status === 'complete') {
      void monitor(tabId, origin, 'offer', 10 * 60_000);
    }
    return;
  }
  if (!change.url && !change.status) return;
  if (origin !== session.origin) {
    if (session.done) stop(tabId, 'Guidance completed.');
    else pause(session, 'Guidance paused at a different site. Return to the approved site to continue.');
    return;
  }
  if (session.done) {
    if (change.status === 'complete' && Date.now() < session.doneUntil) {
      if (tab.url !== session.completedUrl && session.visits.includes(tab.url)) {
        void prepareTab(tab).then(({ ok, security }) => {
          if (ok && !security?.challenge) return offerHelp(tabId, origin, 'recovery');
        }).catch(() => {});
      } else void monitor(tabId, origin, 'recovery', Math.max(100, session.doneUntil - Date.now()));
    }
    return;
  }
  if (!session.visits.includes(tab.url)) session.visits = [...session.visits.slice(-9), tab.url];
  if (change.url || change.status === 'loading') {
    session.controller?.abort();
    session.lastCue = null;
    if (change.status === 'loading') return;
  }
  if (change.status === 'complete' && !session.paused) schedule(session, 'navigation');
});

chrome.permissions.onRemoved.addListener(({ origins }) => {
  for (const origin of origins ?? []) {
    for (const [tabId, session] of sessions) {
      if (origin === session.origin + '/*') {
        optIn.delete(tabId);
        stop(tabId, 'Site access was removed.');
      }
    }
    for (const [tabId, entry] of activations) {
      if (origin === siteFor(entry.url)?.origin + '/*') {
        optIn.delete(tabId);
        stop(tabId, 'Site access was removed.');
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
    if (isSiteBlocked(siteFor(url)?.hostname ?? '', entries)) {
      optIn.delete(tabId);
      stop(tabId, 'Firelens is blocked on this site.');
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url === panelUrl && Number.isInteger(message?.tabId)) {
    if (message.type === 'PREPARE_TAB') {
      chrome.tabs.get(message.tabId).then(prepareTab).then(respond, () => respond({ ok: false }));
      return true;
    }
    if (message.type === 'SET_HELP_OFFER') {
      chrome.tabs.get(message.tabId).then(async (tab) => {
        const site = await allowedSite(tab.url);
        if (!tab.active || !site) return { ok: false };
        optIn.set(tab.id, { origin: site.origin, enabled: message.enabled === true });
        if (!sessions.has(tab.id)) {
          if (message.enabled) {
            if (!await monitor(tab.id, site.origin, 'offer', 10 * 60_000)) {
              optIn.delete(tab.id);
              return { ok: false };
            }
          } else { stopMonitor(tab.id); dropOffer(tab.id); }
        }
        return { ok: true };
      }).then(respond, () => respond({ ok: false }));
      return true;
    }
    if (message.type === 'ACTIVATION_STATUS') {
      const entry = activations.get(message.tabId);
      if (!entry) { respond(null); return false; }
      entry.work.then((result) => {
        const preference = optIn.get(message.tabId);
        respond({ ...result, offerEnabled: preference?.enabled === true,
          helpRequested: preference?.helpRequestedUrl === result.url });
      },
        () => respond(null));
      return true;
    }
  }
  const tabId = sender.tab?.id;
  if (!Number.isInteger(tabId) || (sender.frameId ?? 0) !== 0) return false;
  const session = sessions.get(tabId);
  const sourceOrigin = siteFor(sender.url ?? sender.tab.url)?.origin;
  if (message?.type === 'FRICTION_SIGNAL') {
    const record = monitors.get(tabId);
    if (!record || record.id !== message.monitorId || record.origin !== sourceOrigin || Date.now() >= record.until) return false;
    if (record.mode === 'offer' && !session && !optIn.get(tabId)?.dismissed) {
      void offerHelp(tabId, sourceOrigin, 'initial').catch(() => {});
    } else if (record.mode === 'recovery' && session?.done) {
      void offerHelp(tabId, sourceOrigin, 'recovery').catch(() => {});
    } else if (record.mode === 'cue' && session && !session.done && !session.paused && !session.modelInFlight
      && ['on-device', 'system-1a', 'system-1b'].includes(session.lastCue?.source)
      && session.escalatedStep !== session.step) {
      session.escalatedStep = session.step;
      session.microPlan = null;
      if (['system-1a', 'system-1b'].includes(session.lastCue?.source)) {
        session.bypassSystem1Step = session.step;
        if (session.lastCue?.targetKey) {
          session.rejected = [...new Set([...session.rejected, session.lastCue.targetKey])].slice(-15);
        }
      }
      session.feedback = 'The user still appears stuck after the last cue. Check the relevant controls for a clearer way forward.';
      schedule(session, 'friction');
    }
    return false;
  }
  if (['ACCEPT_OFFER', 'DISMISS_OFFER'].includes(message?.type)) {
    const offer = offers.get(tabId);
    if (!offer || offer.origin !== sourceOrigin || offer.id !== message.offerId) return false;
    if (message.type === 'ACCEPT_OFFER') {
      const opened = chrome.sidePanel.open({ tabId }).then(() => true, () => false);
      if (offer.kind === 'recovery' && session) {
        resumeTask(session);
      } else {
        const url = sender.url ?? sender.tab.url;
        const preference = optIn.get(tabId);
        if (preference) {
          preference.dismissed = true;
          preference.helpRequestedUrl = url;
        }
        offers.delete(tabId);
        void chrome.runtime.sendMessage({ type: 'HELP_REQUESTED', tabId, url }).catch(() => {});
        opened.then((panelOpened) => respond({ ok: true, panelOpened }));
        return true;
      }
    } else if (offer.kind === 'recovery') stop(tabId, 'Guidance completed.');
    else {
      if (optIn.has(tabId)) optIn.get(tabId).dismissed = true;
      dropOffer(tabId);
      stopMonitor(tabId);
    }
    return false;
  }
  if (!session || sourceOrigin !== session.origin) return false;
  if (message.type === 'STOP_GUIDANCE') stop(tabId);
  if (message.type === 'GUIDANCE_DONE') {
    session.completedUrl = sender.url ?? sender.tab.url;
    finishTask(session);
    return false;
  }
  if (message.type !== 'REQUEST_ANALYSIS' || session.done) return false;
  if (message.trigger === 'security') {
    pause(session, 'Complete the site verification before continuing.');
    return false;
  }
  if (message.trigger === 'result' && message.verified === true) {
    session.verifiedFeedback = safeText(message.feedback, 180);
    if (Number.isSafeInteger(message.editedField)) session.editedFields.add(message.editedField);
    if (session.lastCue?.isSubmit) session.submittedForm = true;
    stopMonitor(tabId);
    session.lastCue = null;
    session.pending = null;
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
    session.microPlan = null;
    session.bypassSystem1Step = session.step;
  }
  const feedback = safeText(message.feedback, 200);
  if (feedback) session.feedback = feedback;
  if (session.paused && message.trigger !== 'manual') return false;
  session.paused = false;
  schedule(session, message.trigger);
  return false;
});

function schedule(session, trigger) {
  if (sessions.get(session.tabId) !== session || session.done) return;
  // A hidden or obsolete document invalidates pending inference immediately.
  if (trigger === 'navigation') session.controller?.abort();
  if (session.pending !== 'friction' || ['friction', 'navigation', 'wrong-target', 'manual'].includes(trigger)) {
    session.pending = trigger;
  }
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
    session.editedFields.clear();
    session.attempts = 0;
    session.cache.clear();
    session.microPlan = null;
    session.bypassSystem1Step = null;
    session.submittedForm = false;
  }
  session.scans[context.scan === 'big' ? 'big' : 'small']++;
  const route = trigger === 'friction' ? chooseFrictionRoute({
    mode: session.mode, sensitive: context.security?.sensitive === true, allowVisual: session.allowVisual
  }) : null;
  const localOnly = session.mode === 'local' || context.security?.sensitive === true || ['visual', 'local'].includes(route);
  const stage = { type: 'ACTIVITY', scan: context.scan, scans: session.scans, calls: session.calls,
    step: session.step + 1, route };
  post(panel, stage);
  // Keep a valid, user-edited field out of subsequent waypoint choices for this document.
  const remaining = context.items?.filter((item) => !session.editedFields.has(item.id) || item.state?.invalid);
  const candidates = retrieveContext({ ...context, items: remaining }, session.goal, session.rejected);
  const projected = projectContext(context, candidates, !localOnly);
  const compacted = compactContext(projected);
  const state = stateFingerprint(compacted, compacted.items, context.statuses);
  const key = JSON.stringify([context.documentId, session.goal, session.step, state, session.rejected, localOnly, route]);
  const grounded = candidates.filter((item) => projected.items.some((allowed) => allowed.id === item.id));
  const cached = session.cache.get(key);
  const matches = cached?.guidance.target ? grounded.filter((item) => targetKey(item) === targetKey(cached.guidance.target) && !item.state?.disabled) : [];
  let guidance = matches.length === 1 ? { ...cached.guidance, target: matches[0] } : null;
  let cueSource = guidance ? cached.source : 'local-rule';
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
  if (!guidance) {
    if (busy) {
      guidance = { action: 'wait', target: busy, instruction: 'Waiting for the related part of the page…',
        expected: { kind: 'none', label: '' } };
    } else if (!route) {
      const clarify = clarificationFor(session.goal, { items: grounded });
      const known = clarify ? null : knownCue(session.goal, grounded);
      if (clarify || known) {
        guidance = clarify || known;
        cueSource = 'local-rule';
      } else if (session.bypassSystem1Step !== session.step) {
        // System 1B: Advance cached micro-plan locally if DOM did not diverge.
        if (session.microPlan) {
          const advanced = advanceMicroPlan(session.microPlan, context, {
            editedFields: session.editedFields, rejected: session.rejected, trigger
          });
          if (advanced.valid) {
            guidance = advanced.cue;
            cueSource = 'system-1b';
            session.microPlan = advanced.remainingPlan;
          } else {
            session.microPlan = null;
          }
        }
        // System 1A: Fast, high-confidence local reflexes (0 LLM calls, strict abstention).
        if (!guidance) {
          const fast = system1ACue(session.goal, context, {
            editedFields: session.editedFields,
            rejected: session.rejected,
            proactiveFormFocus: session.proactiveFormFocus,
            submittedForm: session.submittedForm
          });
          if (fast) {
            guidance = fast.cue;
            cueSource = 'system-1a';
          }
        }
      }
    }
  }
  if (!guidance) {
    const goal = safeText(session.goal, 400, !localOnly);
    if (!goal) return pause(session, 'Describe the task without including personal details.', true);
    const prompt = buildPrompt({ goal, context: compacted, progress: safeText(session.verifiedFeedback, 180, !localOnly),
      feedback: safeText(session.feedback, 180, !localOnly) });
    const payloadKey = JSON.stringify([context.documentId, session.step, localOnly, route, state, prompt]);
    if (session.payloads.has(payloadKey) && !retry) return pause(session, 'No new context is available for another cue.', true);
    session.payloads.add(payloadKey);
    await send(tabId, { type: 'SHOW_LOADING', stepCount: session.step });
    if (!await allowedSite(tab.url)) return;
    const boundary = await send(tabId, { type: 'CHECK_SCAN', documentId: context.documentId, revision: context.revision });
    if (!boundary?.ok || boundary.security.challenge || (boundary.security.sensitive && !localOnly)) {
      return pause(session, 'The page changed while checking it. Review this page before continuing.');
    }
    signal.throwIfAborted();
    let screenshot;
    if (route === 'visual' && !boundary.security.sensitive) {
      const epoch = activeTabEpoch.get(tab.windowId);
      const ready = await send(tabId, { type: 'PREPARE_VISUAL', documentId: context.documentId, revision: context.revision });
      if (ready?.ok) {
        try {
          const active = (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0];
          signal.throwIfAborted();
          if (active?.id === tabId && active.url === tab.url && activeTabEpoch.get(tab.windowId) === epoch) {
            const data = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 55 });
            const after = (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0];
            const checked = await send(tabId, { type: 'CHECK_SCAN', documentId: context.documentId, revision: context.revision });
            if (after?.id === tabId && after.url === tab.url && activeTabEpoch.get(tab.windowId) === epoch && checked?.ok && !checked.security.challenge
              && !checked.security.sensitive && await allowedSite(after.url)
              && data.startsWith('data:image/jpeg;base64,') && data.length <= 1_200_000) {
              screenshot = data.slice('data:image/jpeg;base64,'.length);
            }
          }
        } catch { /* A denied screen read can still replan from local text. */ }
        finally { await send(tabId, { type: 'RESTORE_VISUAL', documentId: context.documentId }); }
      }
      signal.throwIfAborted();
      if (!screenshot) post(panel, { ...stage, route: 'local' });
    }
    signal.throwIfAborted();
    session.attempts++;
    session.calls++;
    post(panel, { ...stage, calls: session.calls, route: route === 'visual' && !screenshot ? 'local' : route });
    session.modelInFlight = true;
    try {
      const response = await askPanel(panel, { prompt, localOnly, forceCloud: route === 'cloud',
        ...(screenshot ? { screenshot } : {}) }, signal);
      cueSource = ['on_device', 'on-device'].includes(response.inferenceSource) ? 'on-device'
        : ['in_cloud', 'cloud'].includes(response.inferenceSource) ? 'cloud' : 'unknown';
      guidance = interpretCue(response.text, compacted.items);
      if (guidance.target) guidance.target = grounded.find(({ id }) => id === guidance.target.id);
      session.microPlan = guidance.nextSteps?.length ? createMicroPlan(guidance.nextSteps, context) : null;
      session.failedKey = null;
    } catch (error) {
      if (!signal.aborted) session.failedKey = key;
      throw error;
    } finally {
      session.modelInFlight = false;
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
  if (guidance.target && guidance.action === 'click') session.cache.set(key, { guidance, source: cueSource });
  const refreshedCue = session.lastCue?.key !== key;
  const isSubmit = Boolean(guidance.target?.role === 'button' && /submit|register|continue|next|save|send|apply|confirm|place\s+order|complete|finish|sign\s*up/i.test(guidance.target.label));
  session.lastCue = { source: cueSource, key, targetKey: guidance.target ? targetKey(guidance.target) : null, isSubmit };
  if (['on-device', 'system-1a', 'system-1b'].includes(cueSource) && guidance.target && guidance.action === 'click'
    && session.escalatedStep !== session.step && !session.done) {
    if (refreshedCue) void monitor(tabId, session.origin, 'cue', CUE_WINDOW_MS);
  } else if (!session.done) stopMonitor(tabId);
  post(panel, { type: 'CUE', action: guidance.action, instruction: guidance.instruction, source: cueSource, step: session.step + 1 });
}
