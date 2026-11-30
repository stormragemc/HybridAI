import { buildPrompt, clarificationFor, interpretCue, rankContext } from './guidance-core.js';

const sessions = new Map();
const panels = new Map();
const runtimeState = new Map();
const panelUrl = chrome.runtime.getURL('popup.html');

function openPanelOnClick() {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}
chrome.runtime.onInstalled.addListener(openPanelOnClick);
chrome.runtime.onStartup.addListener(openPanelOnClick);
openPanelOnClick();

function post(panel, message) {
  if (panel.closed) return;
  try {
    panel.port.postMessage(message);
  } catch {
    // A panel that is closing can disconnect between asynchronous operations.
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'firelens-inference' || port.sender?.url !== panelUrl) return;
  const panel = { port, tabId: null, closed: false, pending: new Map() };
  port.onMessage.addListener((message) => {
    if (message.type === 'RESULT') {
      panel.pending.get(message.requestId)?.(message);
    } else if (message.type === 'START' && panel.tabId === null) {
      handleStartGuidance(message, panel)
        .then((result) => post(panel, { type: 'START_RESULT', ...result }))
        .catch((err) => post(panel, { type: 'START_RESULT', ok: false, error: err?.message || String(err) }));
    } else if (message.type === 'CLARIFY') {
      const session = sessions.get(panel.tabId);
      const answer = typeof message.answer === 'string' ? message.answer.trim().slice(0, 400) : '';
      if (session && answer && panels.get(panel.tabId) === panel) {
        session.goal = (session.goal + '\nUser clarification: ' + answer).slice(0, 2400);
        void scheduleAnalysis(panel.tabId, 'clarification');
      }
    }
  });
  port.onDisconnect.addListener(() => {
    panel.closed = true;
    if (panels.get(panel.tabId) === panel) void stop(panel.tabId);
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
      if (error) reject(error);
      else if (result.error) reject(new Error(result.error));
      else resolve(result);
    }
    function cancel() {
      post(panel, { type: 'CANCEL', requestId });
      finish(null, signal.reason || new DOMException('Cancelled', 'AbortError'));
    }
    const timer = setTimeout(() => {
      post(panel, { type: 'CANCEL', requestId });
      finish(null, new Error('Firebase timed out. Check the side panel and try starting guidance again.'));
    }, 300_000);
    panel.pending.set(requestId, (result) => finish(result));
    signal.addEventListener('abort', cancel, { once: true });
    post(panel, { type: 'GENERATE', requestId, request });
  });
}

chrome.tabs.onRemoved.addListener((tabId) => void stop(tabId));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  const session = sessions.get(tabId);
  if (!session || (change.status !== 'complete' && !change.url)) return;
  if (!tab.url?.startsWith(session.origin + '/')) {
    void stop(tabId);
  } else if (change.status === 'complete') {
    void scheduleAnalysis(tabId, 'navigation', { feedback: 'The page changed after navigation.', verified: true });
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!Number.isInteger(sender.tab?.id) || (sender.frameId ?? 0) !== 0) return;
  if (message?.type === 'STOP_GUIDANCE') void stop(sender.tab.id);
  else if (message?.type === 'REQUEST_ANALYSIS') void scheduleAnalysis(sender.tab.id, message.trigger, message);
});

async function handleStartGuidance(message, panel) {
  const { tabId } = message;
  if (!Number.isInteger(tabId)) return { ok: false, error: 'No active tab selected.' };
  if (panels.has(tabId)) return { ok: false, error: 'Firelens is already guiding this tab.' };
  const goal = typeof message.goal === 'string' ? message.goal.trim().slice(0, 1200) : '';
  if (!goal) return { ok: false, error: 'Tell Firelens what you want to accomplish.' };

  const tab = await chrome.tabs.get(tabId);
  if (!tab?.active || !tab.url?.startsWith('https://')) {
    return { ok: false, error: 'Open a secure website tab first.' };
  }
  await ensureContentScript(tabId);
  if (panel.closed || panels.has(tabId)) return { ok: false, error: 'The side panel or tab changed. Start again.' };

  panel.tabId = tabId;
  panels.set(tabId, panel);
  sessions.set(tabId, {
    origin: new URL(tab.url).origin, goal, localImages: message.mode === 'local', stepCount: 0,
    history: [], feedback: '', rejected: [], route: tab.url
  });
  void scheduleAnalysis(tabId, 'initial');
  return { ok: true };
}

async function stop(tabId) {
  const panel = panels.get(tabId);
  panels.delete(tabId);
  sessions.delete(tabId);
  runtimeState.get(tabId)?.abort();
  runtimeState.delete(tabId);
  if (panel) post(panel, { type: 'STOPPED' });
  await safeSendMessage(tabId, { type: 'CLEAR_OVERLAY' });
}

function scheduleAnalysis(tabId, trigger, details = {}) {
  const session = sessions.get(tabId);
  const panel = panels.get(tabId);
  if (!session || !panel || panel.closed) return;
  if (details.verified || trigger === 'navigation') session.rejected = [];
  if (typeof details.rejected === 'string' && details.rejected.length <= 500) {
    session.rejected = [...new Set([...session.rejected, details.rejected])].slice(-15);
  }
  if (typeof details.feedback === 'string') session.feedback = details.feedback.slice(0, 330);
  runtimeState.get(tabId)?.abort();
  const cancellation = new AbortController();
  runtimeState.set(tabId, cancellation);
  return analyzeTab(tabId, session, panel, cancellation.signal);
}

async function ensureContentScript(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    if (res?.ok) return;
  } catch {
    // Content script not yet injected on this already-open tab.
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js']
  });
}

async function safeSendMessage(tabId, payload) {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch {
    return null;
  }
}

function validateBox2d(box) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const nums = box.map((n) => Math.round(Number(n)));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [ymin, xmin, ymax, xmax] = nums.map((n) => Math.max(0, Math.min(1000, n)));
  if (ymax <= ymin || xmax <= xmin) return null;
  return [ymin, xmin, ymax, xmax];
}

async function downscaleDataUrl(dataUrl, maxWidth = 960, quality = 0.72) {
  const fallback = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    if (bitmap.width <= maxWidth) {
      bitmap.close();
      return fallback;
    }
    const scale = maxWidth / bitmap.width;
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const buf = await outBlob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  } catch {
    return fallback;
  }
}

async function getLocalScreenshot(tab, signal) {
  const [before] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (before?.id !== tab.id || before.url !== tab.url) return undefined;
  await safeSendMessage(tab.id, { type: 'PREPARE_SCREENSHOT' });
  try {
    signal.throwIfAborted();
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 76 });
    const [after] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (after?.id !== tab.id || after.url !== tab.url) return undefined;
    return downscaleDataUrl(dataUrl);
  } finally {
    if (!signal.aborted) await safeSendMessage(tab.id, { type: 'SHOW_LOADING' });
  }
}

async function analyzeTab(tabId, session, panel, signal) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab?.active || !tab.url?.startsWith(session.origin + '/')) return;
    await ensureContentScript(tabId);
    signal.throwIfAborted();
    await safeSendMessage(tabId, { type: 'SHOW_LOADING', stepCount: session.stepCount });

    const context = await safeSendMessage(tabId, {
      type: 'COLLECT_CONTEXT', includeOrdinals: /\b\d+(?:st|nd|rd|th)\b/i.test(session.goal)
    });
    if (!context || context.url !== tab.url) return;
    if (session.route !== tab.url) {
      session.route = tab.url;
      session.rejected = [];
    }
    const candidates = rankContext(context, session.goal, session.rejected);
    const prompt = (retry) => buildPrompt({
      goal: session.goal, context, candidates, history: session.history, feedback: session.feedback, retry
    });
    signal.throwIfAborted();
    let guidance = clarificationFor(session.goal, context);
    if (!guidance) {
      let response = await askPanel(panel, { prompt: prompt() }, signal);
      let failure;
      try { guidance = interpretCue(response.text, candidates); }
      catch (error) { failure = error.message; }
      if (failure || (session.localImages && guidance?.action === 'wait')) {
        // A second attempt is bounded. Only a device-only model can receive an image.
        let screenshot;
        if (session.localImages) {
          try { screenshot = await getLocalScreenshot(tab, signal); } catch { signal.throwIfAborted(); }
        }
        signal.throwIfAborted();
        response = await askPanel(panel, { prompt: prompt(failure || 'Check the visible context for the next usable control.'), screenshot }, signal);
        guidance = interpretCue(response.text, candidates);
      }
    }
    signal.throwIfAborted();

    const latestTab = await chrome.tabs.get(tabId);
    if (!latestTab.active || latestTab.url !== tab.url || panels.get(tabId) !== panel) return;
    const rendered = await safeSendMessage(tabId, {
      type: 'RENDER_GUIDANCE', guidance, documentId: context.documentId, revision: context.revision
    });
    if (!rendered?.ok || signal.aborted) return;
    session.stepCount++;
    session.history.push(guidance.instruction);
    session.history = session.history.slice(-4);
    post(panel, { type: 'CUE', action: guidance.action, instruction: guidance.instruction });
  } catch (err) {
    if (signal.aborted || panels.get(tabId) !== panel) return;
    const text = err?.message || 'Unexpected error during visual analysis.';
    await safeSendMessage(tabId, { type: 'SHOW_ERROR', message: text });
  }
}
