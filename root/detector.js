import base from '../detector/model/interaction-friction-v2.json';
import refinement from '../detector/model/interaction-friction-v3.json';
import { createFrictionReader, MODEL_INTERVAL_MS } from '../detector/src/reader.js';

if (!globalThis.__firelensDetectorInstalled) {
  globalThis.__firelensDetectorInstalled = true;
  let session;

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'firelens-detector' || port.sender?.url !== chrome.runtime.getURL('popup.html')) return;
    if (session) {
      session.reader.stop();
      session.port.disconnect();
    }
    let lastReadingAt = -Infinity;
    const reader = createFrictionReader({
      model: { ...base, refinement },
      onReading({ mood, score, decisionPaused }) {
        const now = performance.now();
        if (now - lastReadingAt < MODEL_INTERVAL_MS) return;
        lastReadingAt = now;
        port.postMessage({ type: 'READING', mood, score, paused: decisionPaused });
      }
    });
    session = { port, reader };
    port.onDisconnect.addListener(() => {
      reader.stop();
      if (session?.port === port) session = undefined;
    });
    reader.start();
    port.postMessage({ type: 'READY' });
  });
}
