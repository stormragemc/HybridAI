const fields = [
  'apiKey', 'authDomain', 'databaseURL', 'projectId', 'storageBucket',
  'messagingSenderId', 'appId', 'measurementId'
];

export function parseFirebaseConfig(text) {
  const input = text.trim();
  const object = input.startsWith('{')
    ? input
    : input.match(/\b(?:const|let|var)\s+firebaseConfig\s*=\s*(\{[^{}]*\})/)?.[1];
  if (!object) throw new Error('Paste the whole firebaseConfig block from Project settings → Your apps.');

  let parsed;
  try {
    parsed = JSON.parse(object);
  } catch {
    try {
      // Firebase's JavaScript snippet uses unquoted property names. This never runs pasted code.
      parsed = JSON.parse(object.replace(/([{,]\s*)([a-zA-Z][a-zA-Z0-9]*)(\s*:)/g, '$1"$2"$3')
        .replace(/,\s*}/g, '}'));
    } catch {
      throw new Error('Could not read firebaseConfig. Copy the original Web app configuration from Firebase.');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('firebaseConfig must be an object.');
  }
  for (const field of ['apiKey', 'projectId', 'appId']) {
    if (typeof parsed[field] !== 'string' || !parsed[field].trim()) {
      throw new Error(`firebaseConfig is missing ${field}.`);
    }
  }
  return Object.fromEntries(fields.filter((field) => typeof parsed[field] === 'string')
    .map((field) => [field, parsed[field]]));
}
