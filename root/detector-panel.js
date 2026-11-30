export function installDetectorPanel({ button, status, reading = null }) {
  let tab;
  let connecting = false;
  let port;
  let revision = 0;

  function render(message) {
    status.textContent = message;
    status.hidden = !message;
    button.disabled = !tab || connecting;
    if (button.type === 'checkbox') button.checked = Boolean(port || connecting);
    else button.textContent = port && !connecting ? 'Stop detector' : 'Start detector';
    if (!port && reading) reading.textContent = '';
  }

  function reset(message, disconnected = false) {
    revision++;
    connecting = false;
    const previous = port;
    port = undefined;
    if (!disconnected) previous?.disconnect();
    render(message);
  }

  button.addEventListener('click', async () => {
    if (!tab || connecting) return;
    if (port) {
      reset('Detector stopped.');
      return;
    }

    const target = tab;
    const attempt = ++revision;
    connecting = true;
    render('Starting detector…');
    try {
      const allowed = await chrome.permissions.request({ origins: [target.origin + '/*'] });
      if (revision !== attempt) return;
      if (!allowed) throw Error('Allow access to the current site to run the detector.');
      const current = await chrome.tabs.get(target.id);
      if (revision !== attempt) return;
      if (!current.active || !current.url?.startsWith(target.origin + '/')) throw Error('The active page changed. Try again.');
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId: target.id }, files: ['detector.js']
      });
      if (revision !== attempt) return;
      if (!injected?.documentId) throw Error('Could not attach the detector to this page.');
      const connection = chrome.tabs.connect(target.id, { name: 'firelens-detector', documentId: injected.documentId });
      port = connection;
      connection.onDisconnect.addListener(() => {
        if (port === connection) reset('Detector stopped. Start again to read the current page.', true);
      });
      connection.onMessage.addListener((message) => {
        if (port !== connection) return;
        if (message.type === 'READY') {
          connecting = false;
          render('Detector running on this page.');
        } else if (reading && message.type === 'READING' && Number.isFinite(message.score)) {
          reading.textContent = message.paused ? 'Waiting for page response' : message.mood === 'away' ? 'Inactive'
            : 'Friction score ' + message.score.toFixed(2);
        }
      });
      connection.postMessage?.({ type: 'SHOW_TRACE' });
    } catch (error) {
      if (revision === attempt) reset(error.message || 'Could not start the detector.');
    }
  });

  return (next) => {
    if (tab?.id === next?.id && tab?.origin === next?.origin) return;
    tab = next;
    reset(button.type === 'checkbox' ? '' : 'Detector is off.');
  };
}
