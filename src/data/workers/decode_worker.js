// A compiled WebAssembly.Module is shared by all workers in a tab.
import {decodeField} from '../../../grid/read.mjs';

self.onmessage = async (ev) => {
  const {id,type,buffer,module,spec,projection} = ev.data || {};
  try {
    if (type === 'gridfurl') {
      const response=decodeField(module,buffer,spec,projection);
      const transfer=response.frames ? response.frames.map(f=>f.buffer) : [response.result.data.buffer];
      if (response.result?.cells) transfer.push(response.result.cells.index.buffer);
      self.postMessage({id,ok:true,...response},transfer);
      return;
    }
    if (type === 'gunzipBuffer') {
      const ds = new DecompressionStream('gzip');
      const out = await new Response(new Blob([buffer]).stream().pipeThrough(ds)).arrayBuffer();
      self.postMessage(
        { id, ok: true, buffer: out, rawGzBytes: buffer.byteLength },
        [out]
      );
      return;
    }
    if (type === 'gunzipJson') {
      const ds = new DecompressionStream('gzip');
      const text = await new Response(new Blob([buffer]).stream().pipeThrough(ds)).text();
      const data = JSON.parse(text);
      self.postMessage({ id, ok: true, data, bytes: buffer.byteLength });
      return;
    }
    self.postMessage({ id, ok: false, error: `Unknown worker task: ${type}` });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
