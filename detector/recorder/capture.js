import { createFrictionReader } from '../src/reader.js';
import { SAMPLE_INTERVAL_MS, toSample } from './metrics.js';

let capture;
let starting;

export function startCapture() {
  if (capture) return true;
  starting ??= connectCapture().finally(() => { starting = undefined; });
  return starting;
}

async function connectCapture() {
  const registration = await chrome.runtime.sendMessage({ type: 'capture-ready' });
  if (!registration?.ok || !registration.run) return false;
  const { id, step, startedAt, model, maxRunMs, documentVisits } = registration.run;
  const clockOffset = Date.now() - startedAt - performance.now();
  let samples = [];
  let lastSample = -Infinity;
  let active = true;
  let saving = false;
  const reader = createFrictionReader({
    model,
    documentVisits: documentVisits?.map(({ t, routeId }) => ({ t: t - clockOffset, routeId })),
    onReading(reading) {
      const now = performance.now();
      const elapsed = Math.round(clockOffset + now);
      if (elapsed >= maxRunMs || !chrome.runtime?.id) {
        stop(true);
        return;
      }
      if (now - lastSample < SAMPLE_INTERVAL_MS) return;
      lastSample = now;
      samples.push(toSample(reading, elapsed, step));
    }
  });

  function flush() {
    if (saving || !samples.length || !chrome.runtime?.id) return;
    const batch = samples.splice(0, 24);
    saving = true;
    void chrome.runtime.sendMessage({ type: 'capture-batch', id, step, samples: batch })
      .then((response) => {
        if (!response?.ok) stop(false);
      })
      .catch(() => {
        if (active) samples = [...batch, ...samples].slice(-40);
      })
      .finally(() => { saving = false; });
  }

  function pageHiding() { stop(true); }

  function onMessage(message, _sender, respond) {
    if (message.type !== 'capture-stop' || message.id !== id) return false;
    const remaining = samples.splice(0);
    stop(false);
    respond({ samples: remaining, step });
    return false;
  }

  const timer = window.setInterval(flush, 1000);
  function stop(keepPending) {
    if (!active) return;
    active = false;
    if (keepPending) flush();
    reader.stop();
    window.clearInterval(timer);
    window.removeEventListener('pagehide', pageHiding);
    if (chrome.runtime?.id) chrome.runtime.onMessage.removeListener(onMessage);
    capture = undefined;
  }

  window.addEventListener('pagehide', pageHiding);
  chrome.runtime.onMessage.addListener(onMessage);
  reader.start();
  capture = { stop };
  return true;
}
