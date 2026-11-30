import { InferenceSource } from 'firebase/ai';
import { parseFirebaseConfig } from './config.js';
import { createFirebaseGuide } from './firebase-guide.js';
import { installDetectorPanel } from './detector-panel.js';

const byId = (id) => document.getElementById(id);
const configInput = byId('firebaseConfig');
const tokenInput = byId('debugToken');
const modeInput = byId('mode');
const goalInput = byId('goalInput');
const action = byId('actionBtn');
const setup = byId('setup');
const status = byId('inferenceStatus');
const notice = byId('tabNotice');
const error = byId('errorMsg');
const clarification = byId('clarification');
const setDetectorTab = installDetectorPanel({
  button: byId('detectorBtn'), status: byId('detectorStatus'), reading: byId('detectorReading')
});

let windowId;
let tabId;
let tabOrigin;
let connection;
let active = false;
let starting = false;
const requests = new Map();

function showError(message) {
  error.textContent = message;
  error.classList.toggle('hidden', !message);
}

function render() {
  action.disabled = !tabId || starting;
  action.textContent = starting ? 'Starting…' : active ? 'Stop Guidance' : 'Start Visual Guidance';
  action.classList.toggle('stop', active);
  for (const field of [configInput, tokenInput, modeInput, goalInput]) field.disabled = active || starting;
  notice.textContent = 'Open an HTTPS website in this window to start guidance.';
  notice.classList.toggle('hidden', Boolean(tabId));
}

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  return tab?.url?.startsWith('https://') ? tab : undefined;
}

async function refreshTab() {
  const next = await getTab();
  if (tabId && next?.id !== tabId && connection) {
    const port = connection;
    clearSession(port);
    port.disconnect();
  }
  tabId = next?.id;
  tabOrigin = next ? new URL(next.url).origin : undefined;
  setDetectorTab(next ? { id: tabId, origin: tabOrigin } : undefined);
  render();
}

function clearSession(port) {
  if (connection !== port) return;
  connection = null;
  active = false;
  starting = false;
  for (const controller of requests.values()) controller.abort();
  requests.clear();
  clarification.hidden = true;
  render();
}

function bindConnection(guide) {
  const port = chrome.runtime.connect({ name: 'firelens-inference' });
  connection = port;
  port.onDisconnect.addListener(() => {
    if (connection === port && (active || starting)) status.textContent = 'Session ended. Start guidance again to continue.';
    clearSession(port);
  });
  port.onMessage.addListener(async (message) => {
    if (connection !== port) return;
    if (message.type === 'START_RESULT') {
      starting = false;
      active = message.ok;
      if (message.ok) setup.open = false;
      else {
        showError(message.error);
        clearSession(port);
        port.disconnect();
      }
      render();
      return;
    }
    if (message.type === 'STOPPED') {
      status.textContent = 'Guidance stopped.';
      clearSession(port);
      port.disconnect();
      return;
    }
    if (message.type === 'CUE') {
      clarification.hidden = message.action !== 'clarify';
      if (!clarification.hidden) {
        byId('question').textContent = message.instruction || 'What should Firelens help you do?';
        byId('answer').focus();
      }
      return;
    }
    if (message.type === 'CANCEL') {
      requests.get(message.requestId)?.abort();
      return;
    }
    if (message.type !== 'GENERATE') return;
    const controller = new AbortController();
    requests.set(message.requestId, controller);
    const started = performance.now();
    // An open port alone does not wake a Manifest V3 worker during a model download.
    const keepAlive = setInterval(() => {
      if (connection === port) port.postMessage({ type: 'KEEP_ALIVE' });
    }, 20_000);
    try {
      const result = await guide.generate(message.request, controller.signal);
      if (controller.signal.aborted || connection !== port) return;
      const source = { [InferenceSource.ON_DEVICE]: 'On-device', [InferenceSource.IN_CLOUD]: 'Cloud' }[result.inferenceSource] ?? 'Source unavailable';
      status.textContent = `Last inference · ${source} · ${Math.round(performance.now() - started)} ms`;
      port.postMessage({ type: 'RESULT', requestId: message.requestId, ...result });
    } catch (err) {
      if (connection !== port || controller.signal.aborted) return;
      const messageText = err?.message || 'Firebase could not generate an annotation.';
      showError(messageText);
      port.postMessage({ type: 'RESULT', requestId: message.requestId, error: messageText });
    } finally {
      clearInterval(keepAlive);
      requests.delete(message.requestId);
    }
  });
  return port;
}

action.addEventListener('click', async () => {
  showError('');
  if (active) {
    const port = connection;
    clearSession(port);
    port.disconnect();
    status.textContent = 'Guidance stopped.';
    return;
  }
  if (!tabId || starting) return;
  let config;
  try {
    config = parseFirebaseConfig(configInput.value);
    const debugToken = tokenInput.value.trim();
    if (!debugToken) throw new Error('Enter the App Check debug token registered for this Web app.');
    const mode = modeInput.value;
    const goal = goalInput.value.trim();
    if (!goal) throw new Error('Enter a goal so Firelens knows what you want to do.');
    const origin = tabOrigin;
    status.textContent = 'Preparing guidance…';
    // No await before the device initialization. It needs this click's user activation.
    const guide = createFirebaseGuide({ config, debugToken, mode, onDeviceProgress: (progress) => {
      if (starting || (active && !requests.size)) {
        status.textContent = `Preparing on-device Gemini · ${Math.round(progress * 100)}%`;
      }
    } });
    const permission = chrome.permissions.request({ origins: [origin + '/*'] });
    starting = true;
    render();
    const target = tabId;
    const port = bindConnection(guide);
    if (!await permission) throw new Error('Allow Firelens to read the current site to start guidance.');
    await Promise.all([
      chrome.storage.local.set({ firebaseConfig: config, goal, mode }),
      chrome.storage.session.set({ firelensAppCheckDebugToken: debugToken })
    ]);
    if (connection !== port || tabId !== target || tabOrigin !== origin) return;
    port.postMessage({ type: 'START', tabId: target, goal, mode });
  } catch (err) {
    if (connection) {
      const port = connection;
      clearSession(port);
      port.disconnect();
    }
    starting = false;
    render();
    showError(err?.message || 'Could not start guidance.');
  }
});

clarification.addEventListener('submit', (event) => {
  event.preventDefault();
  const field = byId('answer');
  const answer = field.value.trim();
  if (!answer || !connection) return;
  connection.postMessage({ type: 'CLARIFY', answer });
  clarification.hidden = true;
  field.value = '';
});

async function init() {
  const [saved, temporary, current] = await Promise.all([
    chrome.storage.local.get(['firebaseConfig', 'goal', 'mode']),
    chrome.storage.session.get('firelensAppCheckDebugToken'),
    chrome.windows.getCurrent()
  ]);
  windowId = current.id;
  if (saved.firebaseConfig) configInput.value = JSON.stringify(saved.firebaseConfig, null, 2);
  tokenInput.value = temporary.firelensAppCheckDebugToken || '';
  goalInput.value = saved.goal || '';
  modeInput.value = saved.mode || 'adaptive';
  setup.open = !configInput.value || !tokenInput.value;
  chrome.tabs.onActivated.addListener(({ windowId: changedWindow }) => {
    if (changedWindow === windowId) void refreshTab();
  });
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (tab.windowId === windowId && tab.active && change.url) void refreshTab();
  });
  await refreshTab();
}

init().catch((err) => showError(err?.message || 'Could not open Firelens.'));
