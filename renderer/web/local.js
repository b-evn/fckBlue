// What the phone keeps, so it can read with the PC off: the documents it has
// opened, what it knows about each (place, marks, image choices), the shelf as
// the PC last told it, and an outbox of what it did while away.
//
// One IndexedDB database. Documents are kept as Blobs, the least recently read
// let go first once there are too many or they take too much room.

const NAME = 'fckblue';
const STORES = ['kv', 'docs', 'memo', 'outbox', 'pending'];
const MAX_DOCS = 40;
const MAX_BYTES = 1.5 * 1024 ** 3;

let opening = null;
function db() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return opening;
}

async function run(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    let out;
    Promise.resolve(fn(tx.objectStore(store))).then((v) => { out = v; });
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

function table(store) {
  return {
    get: (key) => run(store, 'readonly', (s) => req(s.get(key))),
    put: (key, value) => run(store, 'readwrite', (s) => req(s.put(value, key))),
    remove: (key) => run(store, 'readwrite', (s) => req(s.delete(key))),
    keys: () => run(store, 'readonly', (s) => req(s.getAllKeys())),
    all: () => run(store, 'readonly', async (s) => {
      const [keys, values] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]);
      return keys.map((key, i) => [key, values[i]]);
    }),
  };
}

export const kv = table('kv');
export const memo = table('memo');
export const outbox = table('outbox');
export const pending = table('pending');
const docStore = table('docs');

// Documents, with a list of what is kept so the oldest can go.
export const docs = {
  async get(key) {
    const d = await docStore.get(key);
    if (d) await touch(key, d.blob.size);
    return d || null;
  },
  async put(key, doc) {
    await docStore.put(key, doc);
    await touch(key, doc.blob.size);
    await trim(key);
  },
  async has(key) {
    const list = (await kv.get('docs')) || [];
    return list.some((d) => d.key === key);
  },
  async list() {
    return (await kv.get('docs')) || [];
  },
};

async function touch(key, size) {
  const list = ((await kv.get('docs')) || []).filter((d) => d.key !== key);
  list.unshift({ key, size, used: Date.now() });
  await kv.put('docs', list);
}

async function trim(keep) {
  const list = (await kv.get('docs')) || [];
  let total = list.reduce((n, d) => n + d.size, 0);
  const out = [];
  for (let i = list.length - 1; i >= 0 && (list.length - out.length > MAX_DOCS || total > MAX_BYTES); i--) {
    if (list[i].key === keep) continue;
    out.push(list[i].key);
    total -= list[i].size;
  }
  if (!out.length) return;
  for (const key of out) await docStore.remove(key);
  await kv.put('docs', list.filter((d) => !out.includes(d.key)));
}

// The phone asks to keep this for good, so the browser does not clear it to make room.
export function keep() {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
