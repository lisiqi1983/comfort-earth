// The async module in <head> runs in parallel with the UI and WebGL imports.
// Only warm the largest required field, via the same IndexedDB and in-flight
// cache used by decodeGridAsync. A returning visitor skips the transfer.
import {shardCache} from './shard_cache.js';

async function prepare() {
  const response = await fetch('data/manifest.json', {cache: 'no-cache'});
  if (!response.ok) throw Error(`Manifest HTTP ${response.status}`);
  const manifest = await response.json();
  const dataRoot = new URL(manifest.data_root || 'data/', document.baseURI);
  const expand = v => {
    if (typeof v === 'string' && v.startsWith('data/')) return dataRoot.href + v.slice(5);
    if (v && typeof v === 'object') for (const k of Object.keys(v)) v[k] = expand(v[k]);
    return v;
  };
  expand(manifest.files);
  shardCache.configureGridFurl(manifest);
  return manifest;
}

export const manifestReady = prepare();
manifestReady.then(({files, data_version}) =>
  shardCache.fetchArrayBufferCached(files.l1_annual + '?v=' + data_version, 'gfz')
).catch(() => {}); // boot handles manifest errors and the normal decoder retries a failed warm-up.
