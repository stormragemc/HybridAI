(async () => {
  const module = await import(chrome.runtime.getURL('recorder/capture.js'));
  if (!globalThis.frictionRecorderResume) {
    globalThis.frictionRecorderResume = true;
    addEventListener('pageshow', (event) => {
      if (event.persisted && chrome.runtime?.id) void Promise.resolve(module.startCapture()).catch(() => {});
    });
  }
  return module.startCapture();
})()
