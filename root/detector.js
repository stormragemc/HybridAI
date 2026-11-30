import base from '../detector/model/interaction-friction-v2.json';
import refinement from '../detector/model/interaction-friction-v3.json';
import { createFrictionGate } from './friction-routing.js';
import { createFrictionReader, MODEL_INTERVAL_MS } from '../detector/src/reader.js';
import { createFrictionOverlay } from './friction-overlay.js';

if (!globalThis.__firelensDetectorInstalled) {
  globalThis.__firelensDetectorInstalled = true;
  let session;
  let monitoring;

  function stopMonitor() {
    monitoring?.reader.stop();
    if (monitoring) clearTimeout(monitoring.timer);
    monitoring = undefined;
  }

  chrome.runtime.onMessage?.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'FRICTION_MONITOR') return false;
    if (message.mode === 'stop') {
      stopMonitor();
      respond({ ok: true });
      return false;
    }
    if (monitoring?.id === message.id) {
      respond({ ok: true });
      return false;
    }
    stopMonitor();
    scrollY = window.scrollY;
    direction = 0;
    turns = [];
    const gate = createFrictionGate();
    const started = performance.now();
    const signal = (kind) => {
      if (monitoring?.id !== message.id || document.hidden) return;
      void chrome.runtime.sendMessage({ type: 'FRICTION_SIGNAL', monitorId: message.id, kind }).catch(() => {});
      if (message.mode !== 'offer') stopMonitor();
    };
    const reader = createFrictionReader({
      model: { ...base, refinement },
      onReading(reading) {
        const now = performance.now();
        const high = gate(reading, now);
        const counters = reading.interaction?.navigation;
        const searching = message.mode === 'recovery' && !reading.decisionPaused
          && reading.mood !== 'away' && now - started >= 450
          && counters?.backtracks >= 1;
        if (high || searching) signal('friction');
      }
    });
    monitoring = { id: message.id, mode: message.mode, reader, timer: setTimeout(stopMonitor, message.duration) };
    reader.start();
    respond({ ok: true });
    return false;
  });

  let scrollY = window.scrollY;
  let direction = 0;
  let turns = [];
  window.addEventListener('scroll', (event) => {
    const y = window.scrollY;
    const difference = y - scrollY;
    if (!event.isTrusted || Math.abs(difference) < 28) return;
    scrollY = y;
    const nextDirection = Math.sign(difference);
    if (monitoring?.mode === 'recovery' && !document.hidden && direction && nextDirection !== direction) {
      const now = performance.now();
      turns = [...turns.filter((t) => t > now - 1600), now];
      if (turns.length >= 3) {
        const id = monitoring.id;
        stopMonitor();
        void chrome.runtime.sendMessage({ type: 'FRICTION_SIGNAL', monitorId: id, kind: 'searching' }).catch(() => {});
      }
    }
    direction = nextDirection;
  }, { passive: true });
  window.addEventListener('popstate', () => {
    if (monitoring?.mode !== 'recovery' || document.hidden) return;
    const id = monitoring.id;
    stopMonitor();
    void chrome.runtime.sendMessage({ type: 'FRICTION_SIGNAL', monitorId: id, kind: 'navigation' }).catch(() => {});
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'firelens-detector' || port.sender?.url !== chrome.runtime.getURL('popup.html')) return;
    if (session) {
      session.reader.stop();
      session.port.disconnect();
    }
    let lastReadingAt = -Infinity;
    let trace;
    port.onMessage?.addListener(({ type }) => {
      if (type === 'SHOW_TRACE' && !trace) trace = createFrictionOverlay();
    });
    const reader = createFrictionReader({
      model: { ...base, refinement },
      onReading(reading) {
        const now = performance.now();
        if (now - lastReadingAt < MODEL_INTERVAL_MS) return;
        lastReadingAt = now;
        trace?.render(reading);
        const { mood, score, decisionPaused } = reading;
        port.postMessage({ type: 'READING', mood, score, paused: decisionPaused });
      }
    });
    session = { port, reader };
    port.onDisconnect.addListener(() => {
      reader.stop();
      trace?.dispose();
      if (session?.port === port) session = undefined;
    });
    reader.start();
    port.postMessage({ type: 'READY' });
  });
}
