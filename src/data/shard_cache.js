import {compile,decodeField} from '../../grid/read.mjs';
import {validateCatalog,fieldSpec,seriesSpec} from '../../grid/catalog.mjs';

// Immutable GridFurl fields and gzip-compressed vector and place data.
const DB_NAME = 'earth-v2-climate-cache-v3';
const STORE = 'shards';
const VERSION = 1;
const MAX_MEM_ENTRIES = 6;

let dbPromise = null;
let resolvedDb = null;
const mem = new Map();
const inflight = new Map();

export const WORKER_COUNT = Math.min(4, Math.max(2, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency - 1 : 2)));
const workers = [];
const workerPending = new Map();
let workerBroken = false;
let workerCrashCount = 0;
let reqSeq = 1;
const pendingJobs = new Map();

function getWorker() {
  if (workerBroken || typeof Worker === 'undefined') return null;
  try {
    if (workers.length < WORKER_COUNT) {
      const workerUrl = new URL('./workers/decode_worker.js', import.meta.url);
      const w = new Worker(workerUrl, {type:'module'});
      workerPending.set(w, 0);
      w.onmessage = (ev) => {
        const { id, ok, error, ...rest } = ev.data || {};
        const job = pendingJobs.get(id);
        if (!job) return;
        pendingJobs.delete(id);
        workerPending.set(w, Math.max(0, (workerPending.get(w) || 1) - 1));
        if (ok) job.resolve(rest);
        else job.reject(new Error(error || 'Worker decode failed'));
      };
      w.onerror = () => {
        const idx = workers.indexOf(w);
        if (idx >= 0) workers.splice(idx, 1);
        workerPending.delete(w);
        try { w.terminate(); } catch {}
        for (const [id, job] of pendingJobs.entries()) {
          if (job.worker === w) {
            pendingJobs.delete(id);
            job.reject(new Error('Worker runtime error'));
          }
        }
        workerCrashCount++;
        if (workers.length === 0 && workerCrashCount >= 3) workerBroken = true;
      };
      workers.push(w);
      return w;
    }
    let best = workers[0];
    let bestLoad = workerPending.get(best) || 0;
    for (let i = 1; i < workers.length; i++) {
      const ld = workerPending.get(workers[i]) || 0;
      if (ld < bestLoad) {
        best = workers[i];
        bestLoad = ld;
      }
    }
    return best;
  } catch {
    workerBroken = true;
    return null;
  }
}

function runWorkerTask(type, buffer, options = {}) {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('Worker unavailable'));
  return new Promise((resolve, reject) => {
    const id = reqSeq++;
    workerPending.set(w, (workerPending.get(w) || 0) + 1);
    pendingJobs.set(id, { resolve, reject, worker: w });
    const xfer = buffer.slice(0);
    try {
      w.postMessage({ id, type, buffer: xfer, ...options }, [xfer]);
    } catch (e) {
      workerPending.set(w, Math.max(0, (workerPending.get(w)||1)-1));
      pendingJobs.delete(id);
      reject(e);
    }
  });
}

function touchMem(url, val) {
  if (mem.has(url)) mem.delete(url);
  mem.set(url, val);
  while (mem.size > MAX_MEM_ENTRIES) {
    const firstKey = mem.keys().next().value;
    if (firstKey === url) break;
    mem.delete(firstKey);
  }
}

function dropMemAfterDecode(url) {
  mem.delete(url);
}

function openDB() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  dbPromise = new Promise((resolve) => {
    let settled = false;
    const done = (db) => {
      if (settled) return;
      settled = true;
      resolvedDb = db || null;
      resolve(resolvedDb);
    };
    const timer = setTimeout(() => done(null), 1500);
    try {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => { clearTimeout(timer); done(req.result); };
      req.onerror = () => { clearTimeout(timer); done(null); };
      req.onblocked = () => { clearTimeout(timer); done(null); };
    } catch {
      clearTimeout(timer);
      done(null);
    }
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key, val) {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(key) {
  const db = resolvedDb || await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function pruneOldVersions(currentVersion) {
  const db = resolvedDb || await openDB();
  if (!db || currentVersion == null) return 0;
  const keepVer = String(currentVersion);
  return new Promise((resolve) => {
    let removed = 0;
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.openCursor();
      req.onsuccess = (ev) => {
        const cur = ev.target.result;
        if (!cur) return;
        const k = String(cur.key || '');
        const m = /[?&]v=([^&]+)/.exec(k);
        if (m && m[1] !== keepVer) {
          cur.delete();
          removed++;
        }
        cur.continue();
      };
      tx.oncomplete = () => resolve(removed);
      tx.onerror = () => resolve(removed);
    } catch {
      resolve(removed);
    }
  });
}

function validateShardBuffer(buffer, kind) {
  if (!buffer || buffer.byteLength < 8) return false;
  const u8 = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  if (kind === 'gfz') {
    return buffer.byteLength>=64 && String.fromCharCode(...u8)==='GridFurl' &&
      new Uint8Array(buffer,8,1)[0]===1;
  }
  if (kind === 'gzip') {
    return u8[0] === 0x1f && u8[1] === 0x8b;
  }
  return true;
}

export async function fetchArrayBufferCached(url, validatorKind = null) {
  if (mem.has(url)) {
    const hit = mem.get(url);
    if (!validatorKind || validateShardBuffer(hit.buffer, validatorKind)) {
      touchMem(url, hit);
      return hit;
    }
    mem.delete(url);
  }
  if (inflight.has(url)) {
    return inflight.get(url);
  }
  const task = (async () => {
    const cached = await idbGet(url);
    if (cached && cached.byteLength > 0) {
      if (!validatorKind || validateShardBuffer(cached, validatorKind)) {
        const entry = { buffer: cached, source: 'IndexedDB' };
        touchMem(url, entry);
        return entry;
      }
      await idbDelete(url);
    }
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
    const ab = await resp.arrayBuffer();
    if (validatorKind && !validateShardBuffer(ab, validatorKind)) {
      throw new Error(`Invalid ${validatorKind} payload for ${url}`);
    }
    void idbPut(url, ab);
    const entry = { buffer: ab, source: 'Network→IDB' };
    touchMem(url, entry);
    return entry;
  })().finally(() => {
    inflight.delete(url);
  });
  inflight.set(url, task);
  return task;
}

let gridManifest;
const fieldPlans = new Map();
export function configureGridFurl(manifest) {
  validateCatalog(manifest.gridfurl);
  if (!Number.isSafeInteger(manifest.data_version)) throw Error('Missing data version');
  gridManifest = manifest;
  const catalog = manifest.gridfurl;
  fieldPlans.clear();
  for (const name of Object.keys(catalog.fields)) {
    const path = new URL(manifest.files.grid_root + '/' + name + '.gfz', document.baseURI);
    fieldPlans.set(path.href, fieldSpec(catalog, name));
  }
}

async function invalidateGrid(url) {
  dropMemAfterDecode(url);
  await idbDelete(url);
}

async function gridBuffer(url) {
  const [module, entry] = await Promise.all([compile(), fetchArrayBufferCached(url, 'gfz')]);
  dropMemAfterDecode(url);
  return {...entry, module, invalidate: () => invalidateGrid(url)};
}

async function decodeGrid(url, spec, projectionJob) {
  // A previously interrupted write may have valid magic and a broken tile.
  // Discard the cached copy and give the network exactly one clean attempt.
  for (let attempt=0;attempt<2;attempt++) {
    // Annual startup can compile its projection while the grid is in flight.
    // Only the resolved options (never a promise) go to the decoder worker.
    const [{module,buffer,source,invalidate}, projection] = await Promise.all([
      gridBuffer(url), projectionJob,
    ]);
    try {
      let answer;
      try {
        answer = await runWorkerTask('gridfurl', buffer, {module, spec, projection});
      } catch (err) {
        if (err.name !== 'DataCloneError' && !/Worker unavailable|Worker runtime error/.test(err.message)) throw err;
        answer = decodeField(module,buffer,spec,projection);
      }
      return {...answer, source};
    } catch (e) {
      await invalidate();
      if (source !== 'IndexedDB' || attempt) throw e;
    }
  }
}

export async function decodePointSeries(kind, tile) {
  const {files, gridfurl, data_version} = gridManifest;
  if (gridfurl.encoding === 'physical') {
    const {numericSeries} = await import('../../grid/region.mjs');
    return numericSeries(gridManifest, kind, tile, document.baseURI);
  }
  const url = new URL(files.rhythm+'/'+kind+'/'+tile+'.gfz?v='+data_version, document.baseURI);
  return (await decodeGrid(url.href, seriesSpec(gridfurl,kind,tile))).frames;
}

export async function decodeGridAsync(url, projection=null) {
  const path = new URL(url, document.baseURI);
  path.search = '';
  path.hash = '';
  const spec = fieldPlans.get(path.href);
  if (!spec) throw Error('Unknown climate field '+path.pathname);
  const {result,source} = await decodeGrid(url,spec,projection);
  return {...result,source};
}

export async function fetchGunzipJson(url) {
  let { buffer, source } = await fetchArrayBufferCached(url, 'gzip');
  dropMemAfterDecode(url);
  const tryJson = async (buf, srcLabel) => {
    try {
      const rep = await runWorkerTask('gunzipJson', buf);
      return { data: rep.data, bytes: rep.bytes, source: srcLabel };
    } catch {
      const ds = new DecompressionStream('gzip');
      const text = await new Response(new Blob([buf]).stream().pipeThrough(ds)).text();
      return { data: JSON.parse(text), bytes: buf.byteLength, source: srcLabel };
    }
  };
  try {
    return await tryJson(buffer, source);
  } catch (err) {
    mem.delete(url);
    await idbDelete(url);
    if (source === 'IndexedDB') {
      ({ buffer, source } = await fetchArrayBufferCached(url, 'gzip'));
      dropMemAfterDecode(url);
      return await tryJson(buffer, source);
    }
    throw err;
  }
}

export async function fetchGunzipBuffer(url) {
  let { buffer, source } = await fetchArrayBufferCached(url, 'gzip');
  dropMemAfterDecode(url);
  const tryBuf = async (buf, srcLabel) => {
    try {
      const rep = await runWorkerTask('gunzipBuffer', buf);
      return { buffer: rep.buffer, rawGzBytes: rep.rawGzBytes, source: srcLabel };
    } catch {
      const ds = new DecompressionStream('gzip');
      const out = await new Response(new Blob([buf]).stream().pipeThrough(ds)).arrayBuffer();
      return { buffer: out, rawGzBytes: buf.byteLength, source: srcLabel };
    }
  };
  try {
    return await tryBuf(buffer, source);
  } catch (err) {
    mem.delete(url);
    await idbDelete(url);
    if (source === 'IndexedDB') {
      ({ buffer, source } = await fetchArrayBufferCached(url, 'gzip'));
      dropMemAfterDecode(url);
      return await tryBuf(buffer, source);
    }
    throw err;
  }
}

export const shardCache = {
  fetchArrayBufferCached,
  configureGridFurl,
  gridBuffer,
  decodeGridAsync,
  fetchGunzipJson,
  fetchGunzipBuffer,
  pruneOldVersions,
};
