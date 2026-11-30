const DEFAULT_GOAL =
  'Find and click the "Show transcript" button hidden inside the YouTube video description.';

const sessions = new Map();

/** @type {Map<number, { inFlight: boolean, pendingTrigger: string | null, abortController: AbortController | null, lastCaptureAt: number }>} */
const runtimeState = new Map();
const panels = new Map();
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
      handleStartGuidance(message.tabId, message.goal, panel)
        .then((result) => post(panel, { type: 'START_RESULT', ...result }))
        .catch((err) => post(panel, { type: 'START_RESULT', ok: false, error: err?.message || String(err) }));
    }
  });
  port.onDisconnect.addListener(() => {
    panel.closed = true;
    if (panels.get(panel.tabId) === panel) void handleStopGuidance(panel.tabId);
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

const FORCE_ABORT_TRIGGERS = new Set(['initial', 'navigation', 'manual']);

function getRuntime(tabId) {
  let state = runtimeState.get(tabId);
  if (!state) {
    state = { inFlight: false, pendingTrigger: null, abortController: null, lastCaptureAt: 0 };
    runtimeState.set(tabId, state);
  }
  return state;
}

async function getSession(tabId) {
  if (typeof tabId !== 'number') return null;
  if (sessions.has(tabId)) {
    return sessions.get(tabId);
  }
  try {
    const key = `session_${tabId}`;
    const stored = await chrome.storage.session.get(key);
    if (stored?.[key]) {
      sessions.set(tabId, stored[key]);
      return stored[key];
    }
  } catch {
    // Ignore storage.session errors if unavailable.
  }
  return null;
}

async function saveSession(tabId, session) {
  sessions.set(tabId, session);
  try {
    await chrome.storage.session.set({ [`session_${tabId}`]: session });
  } catch {
    // Ignore storage.session errors if unavailable.
  }
}

async function deleteSession(tabId) {
  sessions.delete(tabId);
  try {
    await chrome.storage.session.remove(`session_${tabId}`);
  } catch {
    // Ignore storage.session errors if unavailable.
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void handleStopGuidance(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;

  if (type === 'GET_STATUS') {
    getSession(message.tabId)
      .then((session) => {
        sendResponse({
          active: Boolean(session?.active),
          goal: session?.goal || DEFAULT_GOAL,
          stepCount: session?.stepCount || 0
        });
      })
      .catch(() => sendResponse({ active: false, goal: DEFAULT_GOAL, stepCount: 0 }));
    return true;
  }

  if (type === 'STOP_GUIDANCE') {
    const tabId = sender.tab?.id;
    handleStopGuidance(tabId)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  if (type === 'REQUEST_ANALYSIS') {
    const tabId = sender.tab?.id;
    if (typeof tabId === 'number') {
      scheduleAnalysis(tabId, message.trigger || 'user', message.context || null);
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

async function scheduleAnalysis(tabId, trigger, providedContext) {
  const session = await getSession(tabId);
  if (!session?.active || !panels.has(tabId)) return;

  const rt = getRuntime(tabId);
  if (rt.inFlight && !FORCE_ABORT_TRIGGERS.has(trigger)) {
    rt.pendingTrigger = trigger;
    return;
  }
  if (rt.inFlight && rt.abortController) {
    rt.pendingTrigger = null;
    rt.abortController.abort();
  }

  analyzeTab(tabId, trigger, providedContext);
}

async function handleStartGuidance(tabId, goal, panel) {
  if (!Number.isInteger(tabId)) return { ok: false, error: 'No active tab selected.' };
  if (panels.has(tabId)) return { ok: false, error: 'Firelens is already guiding this tab.' };

  const tab = await chrome.tabs.get(tabId);
  if (!tab?.active || !tab.url?.startsWith('https://www.youtube.com/')) {
    return { ok: false, error: 'Open a YouTube tab (https://www.youtube.com/...) to start.' };
  }

  await ensureContentScript(tabId);
  if (panel.closed || panels.has(tabId)) return { ok: false, error: 'The side panel or tab changed. Start again.' };
  panel.tabId = tabId;
  panels.set(tabId, panel);

  const rt = getRuntime(tabId);
  rt.pendingTrigger = null;
  if (rt.abortController) {
    rt.abortController.abort();
  }

  const session = {
    active: true,
    goal: ((typeof goal === 'string' && goal.trim()) || DEFAULT_GOAL).slice(0, 2000),
    stepCount: 0,
    history: []
  };
  await saveSession(tabId, session);

  scheduleAnalysis(tabId, 'initial', null);
  return { ok: true };
}

async function handleStopGuidance(tabId) {
  if (typeof tabId !== 'number') return;
  const panel = panels.get(tabId);
  panels.delete(tabId);
  if (panel) post(panel, { type: 'STOPPED' });
  const rt = runtimeState.get(tabId);
  if (rt) {
    rt.pendingTrigger = null;
    if (rt.abortController) {
      rt.abortController.abort();
    }
    runtimeState.delete(tabId);
  }
  await deleteSession(tabId);
  await safeSendMessage(tabId, { type: 'CLEAR_OVERLAY' });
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

async function analyzeTab(tabId, trigger, providedContext) {
  const session = await getSession(tabId);
  const panel = panels.get(tabId);
  if (!session?.active || !panel) return;

  const rt = getRuntime(tabId);
  const abortController = new AbortController();
  rt.inFlight = true;
  rt.abortController = abortController;
  const startedAt = Date.now();

  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab?.active || !tab.url?.startsWith('https://www.youtube.com/')) {
      await safeSendMessage(tabId, {
        type: 'SHOW_ERROR',
        message: 'Navigated away from YouTube. Return to YouTube or stop guidance.'
      });
      return;
    }

    await ensureContentScript(tabId);

    const sinceLastCapture = Date.now() - rt.lastCaptureAt;
    if (sinceLastCapture < 600) {
      await new Promise((r) => setTimeout(r, 600 - sinceLastCapture));
    }
    if (abortController.signal.aborted) return;

    const context = (await safeSendMessage(tabId, { type: 'PREPARE_CAPTURE' })) || providedContext || {
      url: tab.url,
      title: tab.title || '',
      innerWidth: 1280,
      innerHeight: 720,
      scrollY: 0,
      scrollHeight: 720,
      maxScrollY: 0
    };

    if (abortController.signal.aborted) return;

    const [focused] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (focused?.id !== tabId || focused.url !== tab.url) return;
    rt.lastCaptureAt = Date.now();
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: 80
    });
    const [captured] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    if (captured?.id !== tabId || captured.url !== tab.url) return;
    const base64 = await downscaleDataUrl(dataUrl, 960, 0.72);

    if (abortController.signal.aborted || !session.active) return;

    await safeSendMessage(tabId, {
      type: 'SHOW_LOADING',
      trigger,
      stepCount: session.stepCount
    });

    const recentHistory = session.history.slice(-5);
    const visibleElements = Array.isArray(context.elements) ? context.elements : [];
    const offscreenButtons = Array.isArray(context.offscreenButtons) ? context.offscreenButtons : [];
    const lists = Array.isArray(context.lists) ? context.lists : [];
    const promptText = [
      `Goal: ${session.goal}`,
      `Trigger: ${trigger}`,
      `URL: ${context.url}`,
      `Page Title: ${context.title}`,
      `Viewport: ${context.innerWidth}x${context.innerHeight} CSS px`,
      `Scroll Position: ${Math.round(context.scrollY)} / ${Math.round(context.maxScrollY)} px`,
      lists.length
        ? `Repeated lists on page:\n${lists
            .map((l) => {
              const vis = l.visibleFrom ? `visible #${l.visibleFrom}-#${l.visibleTo}` : 'none in view';
              return `- ${l.listName}: ${l.total} loaded, ${vis} (${l.position})`;
            })
            .join('\n')}`
        : 'Repeated lists on page: none',
      visibleElements.length
        ? `Visible interactive elements:\n${visibleElements
            .map((el) => {
              const ord = el.itemIndex ? ` [item #${el.itemIndex}]` : '';
              return `[${el.id}] ${el.label}${ord} (box: ${el.box.join(',')})`;
            })
            .join('\n')}`
        : 'Visible interactive elements: none detected',
      offscreenButtons.length
        ? `Off-screen buttons nearby:\n${offscreenButtons
            .map((b) => `- ${b.direction} (${b.distance}px): ${b.label}`)
            .join('\n')}`
        : 'Off-screen buttons nearby: none',
      recentHistory.length
        ? `Recent steps:\n${recentHistory
            .map((h, i) => `${i + 1}. [${h.action}] ${h.instruction} (target: ${h.target_label || 'none'})`)
            .join('\n')}`
        : 'Recent steps: none (first analysis)'
    ].join('\n');

    const { text: rawText, inferenceSource } = await askPanel(panel, {
      prompt: promptText,
      screenshot: base64
    }, abortController.signal);
    if (!rawText) {
      throw new Error('Gemini returned an empty response.');
    }

    const parsed = JSON.parse(rawText);
    const matchedEl =
      parsed.action === 'click' && parsed.target_element_id > 0
        ? visibleElements.find((el) => el.id === parsed.target_element_id)
        : null;
    const validBox =
      parsed.action === 'click'
        ? matchedEl?.box || validateBox2d(parsed.box_2d)
        : null;
    const guidance = {
      status: parsed.status || 'in_progress',
      action: parsed.action || 'wait',
      scroll_direction: parsed.scroll_direction || 'none',
      instruction: parsed.instruction || 'Follow the highlighted element.',
      reason: parsed.reason || '',
      target_label: parsed.target_label || '',
      target_item_index: Number.isInteger(parsed.target_item_index) ? parsed.target_item_index : -1,
      box_2d: validBox
    };

    if (abortController.signal.aborted) return;
    const currentTab = await chrome.tabs.get(tabId);
    if (!currentTab.active || currentTab.url !== tab.url || panels.get(tabId) !== panel) return;
    const latestSession = await getSession(tabId);
    if (!latestSession?.active) return;

    latestSession.stepCount += 1;
    latestSession.history.push({
      action: guidance.action,
      instruction: guidance.instruction,
      target_label: guidance.target_label
    });
    if (latestSession.history.length > 6) {
      latestSession.history.shift();
    }
    await saveSession(tabId, latestSession);

    console.debug('[GeminiVisualGuide]', {
      trigger,
      inferenceSource,
      ms: Date.now() - startedAt,
      action: guidance.action,
      target_label: guidance.target_label,
      target_item_index: guidance.target_item_index,
      box_2d: guidance.box_2d
    });

    await safeSendMessage(tabId, {
      type: 'RENDER_GUIDANCE',
      guidance,
      captureScrollY: context.scrollY || 0,
      stepCount: latestSession.stepCount
    });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    await safeSendMessage(tabId, {
      type: 'SHOW_ERROR',
      message: err?.message || 'Unexpected error during visual analysis.'
    });
  } finally {
    if (rt.abortController === abortController) {
      rt.inFlight = false;
      rt.abortController = null;
      const nextTrigger = rt.pendingTrigger;
      rt.pendingTrigger = null;
      if (nextTrigger) {
        const activeSession = await getSession(tabId);
        if (activeSession?.active) {
          analyzeTab(tabId, nextTrigger, null);
        }
      }
    }
  }
}
