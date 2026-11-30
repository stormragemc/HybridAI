import { createFirebaseGuide } from '../root/firebase-guide.js';

const form = document.querySelector('form');
const submit = document.getElementById('submit');
const success = document.getElementById('success');
const status = document.getElementById('cloud-status');
const refresh = () => { submit.disabled = !form.checkValidity(); };
form.addEventListener('input', refresh);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!form.checkValidity()) return;
  form.hidden = true;
  success.hidden = false;
});
document.getElementById('reset').addEventListener('click', () => {
  form.reset();
  success.hidden = true;
  form.hidden = false;
  refresh();
  document.getElementById('name').focus();
});
refresh();
void fetch('/Firelens-Evaluator.zip', { method: 'HEAD' }).then((response) => {
  if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
    document.getElementById('download').hidden = false;
  }
}).catch(() => {});

const ready = fetch('/api/cloud-config', { credentials: 'same-origin' }).then(async (response) => {
  if (!response.ok) return null;
  const { config, siteKey, provider } = await response.json();
  if (!config || !siteKey) return null;
  return createFirebaseGuide({ config, siteKey, recaptchaProvider: provider, mode: 'cloud' });
}).catch(() => null);
void ready.then((guide) => {
  status.textContent = guide ? 'Cloud Gemini is configured. Approve cloud guidance in Firelens to use it.'
    : 'Cloud Gemini is unavailable on this deployment. On-device guidance can still work in supported Chrome profiles.';
});

let remaining = 24;
let pending = false;
Object.defineProperty(window, 'firelensPracticeGenerate', {
  value: async (prompt) => {
    if (typeof prompt !== 'string' || prompt.length > 2600 || !prompt.startsWith('User goal: ')) return { error: 'Invalid practice cue request.' };
    const guide = await ready;
    if (!guide) return { error: 'Cloud Gemini is unavailable on this deployment.' };
    if (pending || remaining <= 0) return { error: 'This practice session has reached its request limit. Try again later.' };
    pending = true;
    remaining--;
    try {
      return await guide.generate({ prompt }, AbortSignal.timeout(45_000));
    } catch (error) {
      if (error?.code?.startsWith('appCheck/')) return { error: 'Firebase App Check did not verify this browser for cloud guidance.' };
      return { error: error?.code === 'AI/fetch-error' ? 'Cloud Gemini could not be reached.' : 'Cloud Gemini denied or could not complete the request.' };
    } finally {
      pending = false;
    }
  }
});
