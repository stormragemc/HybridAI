import { initializeApp } from 'firebase/app';
import { CustomProvider, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider, getToken, initializeAppCheck } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from 'firebase/ai';
import { SYSTEM_INSTRUCTION } from './guidance-prompt.js';

const settings = {
  adaptive: InferenceMode.PREFER_ON_DEVICE,
  local: InferenceMode.ONLY_ON_DEVICE,
  cloud: InferenceMode.ONLY_IN_CLOUD
};

const nextStepProperties = {
  action: { type: 'string', enum: ['click'] },
  target_element_id: { type: 'integer' },
  field_help: { type: 'string' },
  expected_outcome: { type: 'string', enum: ['expanded', 'activated', 'appears', 'navigated', 'none'] },
  outcome_label: { type: 'string' }
};
const schemaProperties = {
  action: { type: 'string', enum: ['click', 'scroll', 'wait', 'done', 'clarify'] },
  scroll_direction: { type: 'string', enum: ['up', 'down', 'none'] },
  instruction: { type: 'string' },
  reason: { type: 'string' },
  field_help: { type: 'string' },
  target_element_id: { type: 'integer' },
  expected_outcome: { type: 'string', enum: ['expanded', 'activated', 'appears', 'navigated', 'none'] },
  outcome_label: { type: 'string' },
  next_steps: { type: 'array', items: { type: 'object', properties: nextStepProperties, required: ['action', 'target_element_id'] } }
};
const requiredProperties = ['action', 'scroll_direction', 'instruction', 'reason', 'field_help', 'target_element_id', 'expected_outcome', 'outcome_label'];
const responseSchema = { type: 'object', properties: schemaProperties, required: requiredProperties };

const localConfig = { apiKey: 'local-only', projectId: 'firelens-local', appId: '1:1:web:firelenslocal' };
const clients = new Map();

function waitForDevice(ready, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const settle = (finish) => (result) => {
      signal.removeEventListener('abort', abort);
      finish(result);
    };
    ready.then(settle(resolve), settle(reject));
  });
}

function getFirebase(config, debugToken, siteKey, recaptchaProvider) {
  const name = debugToken ? 'firelens-dev' : siteKey ? 'firelens-practice' : 'firelens-local';
  const signature = JSON.stringify([config, debugToken, siteKey, recaptchaProvider]);
  const existing = clients.get(name);
  if (existing) {
    if (existing.signature !== signature) {
      throw new Error('Close and reopen the Firelens side panel before switching Firebase projects or tokens.');
    }
    return existing;
  }
  const app = initializeApp(config ?? localConfig, name);
  let appCheck;
  if (debugToken) {
    globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
    const provider = new CustomProvider({
      getToken: async () => { throw Error('App Check debug configuration is unavailable.'); }
    });
    initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: false });
  } else if (siteKey) {
    const provider = recaptchaProvider === 'v3' ? new ReCaptchaV3Provider(siteKey) : new ReCaptchaEnterpriseProvider(siteKey);
    appCheck = initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true });
  }
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const client = { signature, ai, appCheck };
  clients.set(name, client);
  return client;
}

export function createFirebaseGuide({ config, debugToken, siteKey, recaptchaProvider = 'enterprise', mode, onDeviceProgress, onDeviceStatus, cloudGenerate }) {
  if (mode !== 'local' && !debugToken && !siteKey && !cloudGenerate) throw Error('Cloud Gemini is unavailable for this site.');
  if (siteKey && !['enterprise', 'v3'].includes(recaptchaProvider)) throw Error('Unsupported practice App Check provider.');
  const { ai: sdk, appCheck } = getFirebase(config, debugToken, siteKey, recaptchaProvider);
  const createModel = (inferenceMode) => getGenerativeModel(sdk, {
    mode: inferenceMode,
    inCloudParams: {
      model: 'gemini-3.5-flash-lite',
      systemInstruction: SYSTEM_INSTRUCTION,
      generationConfig: { responseMimeType: 'application/json', responseSchema }
    },
    onDeviceParams: {
      createOptions: {
        initialPrompts: [{ role: 'system', content: [{ type: 'text', value: SYSTEM_INSTRUCTION }] }]
      },
      promptOptions: { responseConstraint: responseSchema }
    }
  });

  const primary = cloudGenerate ? null : createModel(settings[mode] ?? settings.local);
  const escalationModel = mode === 'adaptive' && !cloudGenerate ? createModel(InferenceMode.ONLY_IN_CLOUD) : null;
  const localModel = mode === 'adaptive' || cloudGenerate ? createModel(InferenceMode.ONLY_ON_DEVICE) : primary;
  let localReady = Promise.resolve();
  let deviceReady = false;
  if (mode !== 'cloud') {
    onDeviceStatus?.('checking');
    const init = globalThis.LanguageModel
      ? localModel.initializeDeviceModel(onDeviceProgress)
      : Promise.reject(Error('Gemini Nano is unavailable in this Chrome profile.'));
    localReady = init.then(() => {
      deviceReady = true;
      onDeviceStatus?.('ready');
    }, (error) => {
      onDeviceStatus?.('unavailable');
      throw error;
    });
    void localReady.catch(() => {});
  }
  return {
    async generate(request, signal) {
      if (request.forceCloud && (request.localOnly || mode !== 'adaptive')) throw Error('Cloud escalation is unavailable for this task.');
      if (request.screenshot && (!request.localOnly || request.forceCloud)) throw Error('Visual context must stay on device.');
      if (request.localOnly && mode === 'cloud') throw Error('This page needs on-device guidance.');
      const strict = mode === 'local' || request.localOnly;
      if (strict) await waitForDevice(localReady, signal);
      else if (cloudGenerate && mode === 'adaptive' && !request.forceCloud && !deviceReady) {
        await Promise.race([waitForDevice(localReady, signal).catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
      }
      signal.throwIfAborted();
      if (cloudGenerate && !strict && (mode === 'cloud' || request.forceCloud || !deviceReady)) {
        return cloudGenerate(request.prompt, signal);
      }
      const selected = request.forceCloud ? escalationModel : strict || cloudGenerate ? localModel : primary;
      const parts = [{ text: request.prompt }];
      if (request.screenshot && strict) parts.push({ inlineData: { mimeType: 'image/jpeg', data: request.screenshot } });
      try {
        if (appCheck) {
          await getToken(appCheck);
          signal.throwIfAborted();
        }
        const { response } = await selected.generateContent({ contents: [{ role: 'user', parts }] },
          { signal, timeout: 60_000 });
        return { text: response.text(), inferenceSource: response.inferenceSource };
      } catch (error) {
        signal.throwIfAborted();
        if (cloudGenerate && !strict) return cloudGenerate(request.prompt, signal);
        throw error;
      }
    }
  };
}
