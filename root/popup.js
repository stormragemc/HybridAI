import { InferenceSource } from 'firebase/ai';
import { parseFirebaseConfig } from './config.js';
import { createFirebaseGuide } from './firebase-guide.js';
import { installDetectorPanel } from './detector-panel.js';
import { generateOnPracticePage, isPracticePage, PRACTICE_URL } from './practice-cloud.js';
import { BLOCKED_SITES_KEY, isSiteBlocked, normalizeSites } from './scan-policy.js';

const byId = (id) => document.getElementById(id);
byId('practiceLink').href = PRACTICE_URL;
const setDetectorTab = installDetectorPanel({ button: byId('showDetector'), status: byId('detectorStatus') });
const configInput = byId('firebaseConfig');
const tokenInput = byId('debugToken');
const modeInput = byId('mode');
const goalInput = byId('goalInput');
const helpStart = byId('helpStart');
const action = byId('actionBtn');
const setup = byId('setup');
const status = byId('inferenceStatus');
const deviceStatus = byId('deviceStatus');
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
let savedMode;
const offerEnabled = byId('offerEnabled');
const allowVisual = byId('allowVisual');
const stepTitle = byId('stepTitle');
const stepStatus = byId('stepStatus');
const sourceBadge = byId('sourceBadge');
let completed = false;

const sourceNames = {
  'system-1a': 'System 1A · Instant', 'system-1b': 'System 1B · Fast plan',
  'on-device': 'Gemini Nano', cloud: 'Cloud Gemini', 'local-rule': 'Local check', unknown: 'Source unavailable'
};

function showSettings(open) {
  byId('settings').hidden = !open;
  byId('showSettings').setAttribute('aria-expanded', String(open));
}

function showHelpRequest(target, url) {
  if (tabId !== target || currentUrl !== url || active || starting || completed || action.disabled) return;
  showSettings(false);
  helpStart.hidden = false;
  goalInput.focus({ focusVisible: true });
}

function activity({ scans, calls, route, scan, step }) {
  if (scans) {
    byId('bigCount').textContent = scans.big;
    byId('smallCount').textContent = scans.small;
  }
  if (Number.isInteger(calls)) byId('callCount').textContent = calls;
  if (step) byId('stepNumber').textContent = 'Step ' + step;
  if (scan) stepStatus.textContent = scan === 'big' ? 'Checking this page locally…' : 'Checking the relevant controls…';
  const text = {
    cloud: 'Still stuck after a Nano cue. Replanning with approved cloud Gemini.',
    visual: 'Still stuck after a Nano cue. Checking the visible page on device.',
    local: 'Still stuck after a Nano cue. Rechecking the page on device.'
  }[route];
  if (text) {
    byId('routeStatus').hidden = false;
    byId('routeStatus').textContent = text;
    byId('activity').open = true;
    stepStatus.textContent = text;
  }
}

function pageReady(result, url) {
  preparedUrl = result.security?.challenge ? undefined : url;
  scanStatus.textContent = result.security?.challenge ? 'Complete site verification before continuing.'
    : result.security?.sensitive ? 'Page checked locally. Sensitive fields require on-device guidance.'
      : 'Page checked locally. Ready for your goal.';
  if (result.scan === 'big') byId('bigCount').textContent = '1';
  if (typeof result.offerEnabled === 'boolean') offerEnabled.checked = result.offerEnabled;
}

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
  action.textContent = starting ? 'Starting…' : 'Start guidance';
  byId('goalCard').hidden = active || completed;
  byId('stepCard').hidden = !active || completed;
  byId('doneCard').hidden = !completed;
  byId('cloudConsent').hidden = modeInput.value === 'local';
  byId('pageCard').dataset.ready = String(preparedUrl === currentUrl && Boolean(currentUrl));
  offerEnabled.disabled = !tabId || Boolean(blocked) || preparing || active || completed;
  for (const field of [configInput, tokenInput, modeInput, goalInput, cloudApproved, continueGuidance]) field.disabled = active || starting;
  allowVisual.disabled = active || starting || modeInput.value === 'cloud';
  notice.textContent = 'Open an HTTPS website in this window to start guidance.';
  notice.classList.toggle('hidden', Boolean(tabId));
}

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  return tab?.url?.startsWith('https://') ? tab : undefined;
}

async function refreshTab() {
  const next = await getTab();
  if (tabId && next?.id !== tabId) {
    completed = false;
    offerEnabled.checked = false;
    helpStart.hidden = true;
  }
  if (tabId && next?.id !== tabId && connection) {
    const port = connection;
    clearSession(port);
    port.disconnect();
  }
  tabId = next?.id;
  const origin = next ? new URL(next.url).origin : undefined;
  if (origin !== tabOrigin) offerEnabled.checked = false;
  tabOrigin = origin;
  setDetectorTab(origin && !isSiteBlocked(new URL(origin).hostname, blockedSites) ? { id: tabId, origin } : undefined);
  if (currentUrl !== next?.url) {
    currentUrl = next?.url;
    preparedUrl = undefined;
    helpStart.hidden = true;
    scanStatus.textContent = '';
    byId('practiceLink').hidden = isPracticePage(currentUrl);
    if (!savedMode && !active && !starting) modeInput.value = isPracticePage(currentUrl) ? 'adaptive' : 'local';
    if (isPracticePage(currentUrl) && !goalInput.value) goalInput.value = 'Complete the sample business registration form.';
  }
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
      if (message.ok) {
        helpStart.hidden = true;
        setup.open = false;
        showSettings(false);
      }
      else {
        showError(message.error);
        clearSession(port);
        port.disconnect();
      }
      render();
      return;
    }
    if (message.type === 'ACTIVITY') {
      activity(message);
      return;
    }
    if (message.type === 'PAUSED') {
      stepStatus.textContent = message.message;
      nextCue.hidden = false;
      return;
    }
    if (message.type === 'DONE') {
      completed = true;
      active = false;
      byId('doneMessage').textContent = 'You’ve reached the end of this task.';
      byId('recoveryActions').hidden = true;
      render();
      return;
    }
    if (message.type === 'RECOVERY_OFFER') {
      byId('doneMessage').textContent = 'Still need help? You can pick up where you left off.';
      byId('recoveryActions').hidden = false;
      return;
    }
    if (message.type === 'RESUMED') {
      completed = false;
      active = true;
      stepTitle.textContent = 'Picking up where you left off';
      stepStatus.textContent = 'Checking the current page…';
      render();
      return;
    }
    if (message.type === 'STOPPED') {
      if (completed) byId('recoveryActions').hidden = true;
      else status.textContent = message.message || 'Guidance stopped.';
      clearSession(port);
      port.disconnect();
      return;
    }
    if (message.type === 'CUE') {
      nextCue.hidden = true;
      stepTitle.textContent = message.action === 'done' ? 'Check that your goal is complete' : message.instruction || 'Check the highlighted control';
      stepStatus.textContent = message.action === 'wait' ? 'Waiting for the page to respond.'
        : message.action === 'done' ? 'Verify the result or choose Confirm done on the page.' : '';
      byId('stepNumber').textContent = 'Step ' + (message.step || 1);
      sourceBadge.textContent = sourceNames[message.source] ?? '';
      sourceBadge.hidden = !sourceBadge.textContent;
      if (message.source === 'local-rule') status.textContent = 'This cue was resolved by a local check.';
      else if (message.source === 'system-1a') { status.textContent = 'Resolved instantly on-device (System 1A · 0 model calls).'; deviceStatus.hidden = true; }
      else if (message.source === 'system-1b') { status.textContent = 'Advanced via verified local micro-plan (System 1B · 0 extra calls).'; deviceStatus.hidden = true; }
      clarification.hidden = message.action !== 'clarify';
      if (!clarification.hidden) {
        byId('question').textContent = 'Your answer';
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
    status.textContent = 'Running model inference…';
    // An open port alone does not wake a Manifest V3 worker during a model download.
    const keepAlive = setInterval(() => {
      if (connection === port) port.postMessage({ type: 'KEEP_ALIVE' });
    }, 20_000);
    try {
      const result = await guide.generate(message.request, controller.signal);
      if (controller.signal.aborted || connection !== port) return;
      const source = { [InferenceSource.ON_DEVICE]: 'on-device', [InferenceSource.IN_CLOUD]: 'cloud' }[result.inferenceSource] ?? 'unknown';
      status.textContent = 'Last inference · ' + sourceNames[source] + ' · ' + Math.round(performance.now() - started) + ' ms';
      port.postMessage({ type: 'RESULT', requestId: message.requestId, ...result, inferenceSource: source });
    } catch (err) {
      if (connection !== port || controller.signal.aborted) return;
      const messageText = err?.message || 'Firebase could not generate an annotation.';
      status.textContent = 'Model inference unavailable.';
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
  if (active || completed || !tabId || starting) return;
  let config;
  try {
    const debugToken = tokenInput.value.trim();
    const mode = modeInput.value;
    const target = tabId;
    const practice = isPracticePage(currentUrl);
    if (debugToken) config = parseFirebaseConfig(configInput.value);
    if (!debugToken && !practice && mode !== 'local') throw Error('Cloud access is available on the practice form. Choose On-device only for this site.');
    if (mode !== 'local' && !cloudApproved.checked) throw new Error('Approve redacted cloud context or select On-device only.');
    const goal = goalInput.value.trim();
    if (!goal) throw new Error('Enter a goal so Firelens knows what you want to do.');
    const origin = tabOrigin;
    status.textContent = 'Preparing guidance…';
    stepTitle.textContent = 'Preparing guidance';
    stepStatus.textContent = 'Checking the current page…';
    sourceBadge.hidden = true;
    byId('routeStatus').hidden = true;
    byId('smallCount').textContent = '0';
    byId('callCount').textContent = '0';
    deviceStatus.hidden = mode === 'cloud';
    // No await before the device initialization. It needs this click's user activation.
    const guide = createFirebaseGuide({ config, debugToken, mode,
      cloudGenerate: practice && !debugToken && mode !== 'local' ? (prompt, signal) => generateOnPracticePage(target, prompt, signal) : undefined,
      onDeviceStatus: (state) => {
        deviceStatus.textContent = {
          checking: 'Checking Gemini Nano availability…',
          ready: 'Gemini Nano ready.',
          unavailable: 'Gemini Nano is unavailable in this Chrome profile.'
        }[state];
      }, onDeviceProgress: (progress) => {
      deviceStatus.textContent = `Downloading Gemini Nano · ${Math.round(progress * 100)}%`;
    } });
    const permission = chrome.permissions.request({ origins: [origin + '/*'] });
    starting = true;
    render();
    const port = bindConnection(guide);
    if (!await permission) throw new Error('Allow Firelens to read the current site to start guidance.');
    savedMode = mode;
    await chrome.storage.local.set(config ? { firebaseConfig: config, mode } : { mode });
    if (debugToken) await chrome.storage.session.set({ firelensAppCheckDebugToken: debugToken });
    else await chrome.storage.session.remove('firelensAppCheckDebugToken');
    if (connection !== port || tabId !== target || tabOrigin !== origin) return;
    const proactiveFormFocus = !helpStart.hidden;
    port.postMessage({ type: 'START', tabId: target, goal, mode,
      cloudApproved: cloudApproved.checked, continueGuidance: continueGuidance.checked, allowVisual: allowVisual.checked, proactiveFormFocus });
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
    pageReady(result, url);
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
byId('showSettings').addEventListener('click', () => showSettings(byId('settings').hidden));
modeInput.addEventListener('change', () => {
  cloudApproved.checked = false;
  allowVisual.disabled = modeInput.value === 'cloud';
  render();
});
offerEnabled.addEventListener('change', () => {
  if (!tabOrigin) return;
  const target = tabId;
  const url = currentUrl;
  const enabled = offerEnabled.checked;
  const access = enabled ? chrome.permissions.request({ origins: [tabOrigin + '/*'] }) : Promise.resolve(true);
  void access.then(async (allowed) => {
    if (target !== tabId || url !== currentUrl) return;
    if (!allowed) throw Error('Site access was declined.');
    const result = await chrome.runtime.sendMessage({ type: 'SET_HELP_OFFER', tabId: target, enabled });
    if (!result?.ok) throw Error('Could not change the help offer setting.');
    if (enabled) await prepareCurrent();
  }).catch((error) => {
    if (target !== tabId || url !== currentUrl) return;
    offerEnabled.checked = !enabled;
    showError(error.message);
  });
});
byId('stopGuidance').addEventListener('click', () => {
  const port = connection;
  if (!port) return;
  clearSession(port);
  port.disconnect();
  status.textContent = 'Guidance stopped.';
});
byId('resumeGuidance').addEventListener('click', () => connection?.postMessage({ type: 'RESUME_RECOVERY' }));
byId('dismissRecovery').addEventListener('click', () => {
  byId('recoveryActions').hidden = true;
  connection?.postMessage({ type: 'DISMISS_RECOVERY' });
  byId('doneMessage').textContent = 'You’ve reached the end of this task.';
});
byId('anotherTask').addEventListener('click', () => {
  const port = connection;
  if (port) { clearSession(port); port.disconnect(); }
  completed = false;
  goalInput.value = '';
  cloudApproved.checked = false;
  allowVisual.checked = false;
  byId('routeStatus').hidden = true;
  byId('smallCount').textContent = '0';
  byId('callCount').textContent = '0';
  render();
  goalInput.focus();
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
  savedMode = saved.mode;
  modeInput.value = savedMode || 'local';
  allowVisual.disabled = modeInput.value === 'cloud';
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
  chrome.runtime.onMessage?.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && !sender.tab && message.type === 'HELP_REQUESTED') {
      showHelpRequest(message.tabId, message.url);
    }
  });
  await refreshTab();
  const target = tabId;
  if (target) {
    const result = await chrome.runtime.sendMessage({ type: 'ACTIVATION_STATUS', tabId: target });
    if (result?.ok && target === tabId && result.url === currentUrl) {
      pageReady(result, currentUrl);
      render();
      if (result.helpRequested) showHelpRequest(target, result.url);
    }
  }
}

init().catch((err) => showError(err?.message || 'Could not open Firelens.'));
