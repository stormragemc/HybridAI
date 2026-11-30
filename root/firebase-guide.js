import { initializeApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck } from 'firebase/app-check';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from 'firebase/ai';
import { SYSTEM_INSTRUCTION } from './guidance-prompt.js';

const settings = {
  adaptive: InferenceMode.PREFER_ON_DEVICE,
  local: InferenceMode.ONLY_ON_DEVICE,
  cloud: InferenceMode.ONLY_IN_CLOUD
};

const schemaProperties = {
  action: { type: 'string', enum: ['click', 'scroll', 'wait', 'done', 'clarify'] },
  scroll_direction: { type: 'string', enum: ['up', 'down', 'none'] },
  instruction: { type: 'string' },
  reason: { type: 'string' },
  target_element_id: { type: 'integer' },
  expected_outcome: { type: 'string', enum: ['expanded', 'activated', 'appears', 'navigated', 'none'] },
  outcome_label: { type: 'string' }
};
const responseSchema = { type: 'object', properties: schemaProperties, required: Object.keys(schemaProperties) };

let firebase;
let establishedConfig;
let ai;
let installedDebugToken;

function getFirebase(config, debugToken) {
  const serialized = JSON.stringify(config);
  if (firebase) {
    if (serialized !== establishedConfig || debugToken !== installedDebugToken) {
      throw new Error('Close and reopen the Firelens side panel before switching Firebase projects or tokens.');
    }
    return ai;
  }

  // The SDK exchanges the registered debug token before it would call this provider.
  globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
  const app = initializeApp(config);
  const debugOnlyProvider = new CustomProvider({
    getToken: async () => {
      throw new Error('Set up an App Check provider for this debug build.');
    }
  });
  initializeAppCheck(app, { provider: debugOnlyProvider, isTokenAutoRefreshEnabled: false });
  ai = getAI(app, { backend: new GoogleAIBackend() });
  firebase = app;
  establishedConfig = serialized;
  installedDebugToken = debugToken;
  return ai;
}

export function createFirebaseGuide({ config, debugToken, mode, onDeviceProgress }) {
  const model = getGenerativeModel(getFirebase(config, debugToken), {
    mode: settings[mode] ?? settings.adaptive,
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

  let ready = Promise.resolve();
  if (mode !== 'cloud') {
    // Call directly in the Start click handler while Chrome's user activation is present.
    const initialization = model.initializeDeviceModel(onDeviceProgress);
    if (mode === 'local') {
      ready = initialization;
      // The request handler awaits the original promise and displays its error.
      void ready.catch(() => {});
    } else {
      void initialization.catch(() => {});
    }
  }
  return {
    async generate(request, signal) {
      await ready;
      signal.throwIfAborted();
      const parts = [{ text: request.prompt }];
      if (request.screenshot) parts.push({ inlineData: { mimeType: 'image/jpeg', data: request.screenshot } });
      const { response } = await model.generateContent({ contents: [{ role: 'user', parts }] },
        { signal, timeout: 60_000 });
      return { text: response.text(), inferenceSource: response.inferenceSource };
    }
  };
}
