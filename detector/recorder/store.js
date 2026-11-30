let database;

function open() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('friction-research-recorder', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('runs', { keyPath: 'id' });
      const batches = db.createObjectStore('batches', { autoIncrement: true });
      batches.createIndex('runId', 'runId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = undefined;
      reject(request.error);
    };
  });
  return database;
}

async function operation(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

export const saveRun = (run) => operation('runs', 'readwrite', (store) => store.put(run));
export const allRuns = () => operation('runs', 'readonly', (store) => store.getAll());
export const saveBatch = (runId, samples) => operation('batches', 'readwrite',
  (store) => store.add({ runId, samples }));
export async function getSamples(id) {
  const batches = await operation('batches', 'readonly', (store) => store.index('runId').getAll(id));
  return batches.flatMap(({ samples }) => samples).sort((a, b) => a.t - b.t);
}
