import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFirebaseConfig } from '../root/config.js';

const config = { apiKey: 'test-key', projectId: 'firelens-test', appId: '1:123:web:abc', authDomain: 'firelens.test' };

test('accepts the Firebase JavaScript snippet and preserves config fields', () => {
  const snippet = `
    import { initializeApp } from "firebase/app";
    const firebaseConfig = {
      apiKey: "test-key",
      projectId: "firelens-test",
      appId: "1:123:web:abc",
      authDomain: "firelens.test",
    };
    initializeApp(firebaseConfig);
  `;
  assert.deepEqual(parseFirebaseConfig(snippet), config);
  assert.deepEqual(parseFirebaseConfig(JSON.stringify(config)), config);
});

test('requires the app identity and rejects executable expressions', () => {
  assert.throws(() => parseFirebaseConfig('{"apiKey":"test-key"}'), /missing projectId/);
  assert.throws(() => parseFirebaseConfig('const firebaseConfig = { apiKey: prompt("key") };'), /Could not read/);
});
