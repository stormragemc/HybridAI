import { InferenceSource } from 'firebase/ai';
import { parseFirebaseConfig } from './config.js';
import { createFirebaseGuide } from './firebase-guide.js';
import { installDetectorPanel } from './detector-panel.js';
import { BLOCKED_SITES_KEY, isSiteBlocked, normalizeSites } from './scan-policy.js';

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
const enable = byId('activateScan');
const scanStatus = byId('scanStatus');
const cloudApproved = byId('cloudApproved');
const continueGuidance = byId('continueGuidance');
const nextCue = byId('nextCue');
const blockedSitesInput = byId('blockedSites');
let blockedSites = [];
let preparedUrl;
let currentUrl;
let preparing = false;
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
  const blocked = tabOrigin && isSiteBlocked(new URL(tabOrigin).hostname, blockedSites);
  enable.disabled = !tabId || Boolean(blocked) || preparing || active;
  enable.hidden = preparedUrl === currentUrl && Boolean(currentUrl);
  byId('blockCurrentSite').disabled = !tabId || Boolean(blocked);
  action.disabled = !tabId || Boolean(blocked) || starting || preparing;
  action.textContent = starting ? 'Starting…' : active ? 'Stop Guidance' : 'Start Visual Guidance';
  action.classList.toggle('stop', active);
  for (const field of [configInput, tokenInput, modeInput, goalInput, cloudApproved, continueGuidance]) field.disabled = active || starting;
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
  if (currentUrl !== next?.url) {
    currentUrl = next?.url;
    preparedUrl = undefined;
    scanStatus.textContent = '';
  }
  setDetectorTab(next && !isSiteBlocked(new URL(tabOrigin).hostname, blockedSites)
    ? { id: tabId, origin: tabOrigin } : undefined);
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
  nextCue.hidden = true;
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
    if (message.type === 'PAUSED') {
      status.textContent = message.message;
      nextCue.hidden = false;
      return;
    }
    if (message.type === 'DONE' || message.type === 'STOPPED') {
      status.textContent = message.type === 'DONE' ? 'Done!' : message.message || 'Guidance stopped.';
      clearSession(port);
      port.disconnect();
      return;
    }
    if (message.type === 'CUE') {
      nextCue.hidden = true;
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
    if (mode !== 'local' && !cloudApproved.checked) throw new Error('Approve redacted cloud context or select On-device only.');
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
      chrome.storage.local.set({ firebaseConfig: config, mode }),
      chrome.storage.session.set({ firelensAppCheckDebugToken: debugToken })
    ]);
    if (connection !== port || tabId !== target || tabOrigin !== origin) return;
    port.postMessage({ type: 'START', tabId: target, goal, mode,
      cloudApproved: cloudApproved.checked, continueGuidance: continueGuidance.checked });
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

async function prepareCurrent() {
  if (!tabId || preparing) return;
  const target = tabId;
  const url = currentUrl;
  preparing = true;
  scanStatus.textContent = 'Checking this page locally…';
  render();
  try {
    const result = await chrome.runtime.sendMessage({ type: 'PREPARE_TAB', tabId: target });
    if (tabId !== target || currentUrl !== url) return;
    if (!result?.ok) throw Error(result?.error || 'Could not check this page.');
    preparedUrl = url;
    scanStatus.textContent = result.security?.challenge ? 'Complete the site verification before starting guidance.'
      : result.security?.sensitive ? 'Page checked. Sensitive controls require on-device guidance.'
        : 'Page checked locally. Enter a goal to start guidance.';
  } catch (err) {
    if (currentUrl === url) scanStatus.textContent = err.message || 'Could not check this page.';
  } finally {
    preparing = false;
    render();
  }
}
enable.addEventListener('click', () => {
  if (!tabOrigin) return;
  const target = tabId;
  const url = currentUrl;
  // Requesting site access needs the button gesture.
  const permission = chrome.permissions.request({ origins: [tabOrigin + '/*'] });
  void permission.then((granted) => {
    if (granted && tabId === target && currentUrl === url) return prepareCurrent();
    scanStatus.textContent = 'Site access was declined.';
  }).catch(() => { scanStatus.textContent = 'Site access was unavailable.'; });
});
nextCue.addEventListener('click', () => {
  connection?.postMessage({ type: 'NEXT' });
  nextCue.hidden = true;
});
async function setBlockedSites(entries) {
  await chrome.storage.local.set({ [BLOCKED_SITES_KEY]: entries });
  blockedSites = entries;
  blockedSitesInput.value = entries.join('\n');
  await refreshTab();
}
byId('saveBlockedSites').addEventListener('click', () => {
  void setBlockedSites(normalizeSites(blockedSitesInput.value)).catch(() => showError('Could not save blocked sites.'));
});
byId('blockCurrentSite').addEventListener('click', () => {
  if (tabOrigin) void setBlockedSites(normalizeSites([...blockedSites, new URL(tabOrigin).hostname].join(' ')))
    .catch(() => showError('Could not block this site.'));
});

async function init() {
  const [saved, temporary, current] = await Promise.all([
    chrome.storage.local.get(['firebaseConfig', 'mode', BLOCKED_SITES_KEY]),
    chrome.storage.session.get('firelensAppCheckDebugToken'),
    chrome.windows.getCurrent()
  ]);
  windowId = current.id;
  if (saved.firebaseConfig) configInput.value = JSON.stringify(saved.firebaseConfig, null, 2);
  tokenInput.value = temporary.firelensAppCheckDebugToken || '';
  blockedSites = saved[BLOCKED_SITES_KEY] ?? [];
  blockedSitesInput.value = blockedSites.join('\n');
  modeInput.value = saved.mode || 'local';
  setup.open = !configInput.value || !tokenInput.value;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[BLOCKED_SITES_KEY]) {
      blockedSites = changes[BLOCKED_SITES_KEY].newValue ?? [];
      blockedSitesInput.value = blockedSites.join('\n');
      void refreshTab();
    }
  });
  chrome.tabs.onActivated.addListener(({ windowId: changedWindow }) => {
    if (changedWindow === windowId) void refreshTab();
  });
  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    if (tab.windowId === windowId && tab.active && change.url) void refreshTab();
  });
  await refreshTab();
  const target = tabId;
  if (target) {
    const result = await chrome.runtime.sendMessage({ type: 'ACTIVATION_STATUS', tabId: target });
    if (result?.ok && target === tabId && result.url === currentUrl) {
      if (!result.security?.challenge) preparedUrl = currentUrl;
      scanStatus.textContent = result.security?.challenge ? 'Complete the site verification before starting guidance.'
        : 'Page checked locally. Enter a goal to start guidance.';
      render();
    }
  }
}

init().catch((err) => showError(err?.message || 'Could not open Firelens.'));
