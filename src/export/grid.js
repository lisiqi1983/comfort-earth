import {compile} from '../../vendor/gridfurl/0.1.0/gridfurl.mjs';
import {research} from './dataset.js';

// Only request the viewer for native exports. Never bundle an error page,
// a redirected document or a different build. Data exports also work offline
// when the viewer has not previously been cached.
async function loadViewer(link,signal) {
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  const timeout=setTimeout(cancel,3000);
  signal.addEventListener('abort',cancel,{once:true});
  try {
    const integrity=link.dataset.integrity;
    if(!integrity || !('integrity' in Request.prototype)) return null;
    const response=await fetch(link.href,{integrity,signal:controller.signal,
      cache:'force-cache',mode:'same-origin',redirect:'error'});
    if(!response.ok) return null;
    return {file:link.download,integrity,html:await response.text()};
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort',cancel);
  }
}

export async function gridPackage(snap,engine,grid,signal,viewerLink) {
  const {meta,tables}=snap;
  const {rows,cols}=grid;
  if(rows*cols!==engine.gridScores.length) throw Error('Unexpected score grid');
  // Use the CPU scoring grid, before display-only interpolation/coastal repairs.
  const map=new Float32Array(rows*cols).fill(NaN);
  for(const i of engine.validLand) map[i]=engine.gridScores[i];
  const table=tables[0],keys=[],indices=[];
  table.fields.forEach((f,i)=>{if(f.type==='number'){indices.push(i);keys.push(f.key)}});
  const matrix=new Float32Array(meta.record_count*indices.length);
  let j=0;
  for(const row of table.rows())for(const i of indices)matrix[j++]=Number.isFinite(row[i])?row[i]:NaN;
  if(j!==matrix.length)throw Error('Unexpected table size');
  const viewerTask=loadViewer(viewerLink,signal);
  const module=await compile();
  if(signal.aborted) throw Error('Cancelled');
  const worker=new Worker(new URL('./grid_worker.js',import.meta.url),{type:'module'});
  const arrays=[{values:map,rows,cols},{values:matrix,rows:meta.record_count,cols:keys.length,byColumn:true}];
  let cancel;
  const files=await new Promise((resolve,reject)=>{
    cancel=()=>reject(Error('Cancelled'));
    signal.addEventListener('abort',cancel,{once:true});
    worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.files);
    worker.onmessageerror=worker.onerror=()=>reject(Error('GridFurl worker failed'));
    worker.postMessage({module,arrays},[map.buffer,matrix.buffer]);
  }).finally(()=>{signal.removeEventListener('abort',cancel);worker.terminate()});
  const viewer=await viewerTask;
  if(signal.aborted) throw Error('Cancelled');
  const matrixFile=meta.view+'.gfz';
  meta.gridfurl={
    format_version:1,reader:'https://github.com/lisiqi1983/GridFurl/releases/tag/v0.1.0',
    viewer:viewer?{file:viewer.file,integrity:viewer.integrity,license:'Apache-2.0'}:null,
    dtype:'float32',missing:'NaN',max_error:0,
    map:{file:'scores.gfz',shape:[rows,cols],valid_land_cells:engine.validLand.length,
      axes:['latitude','longitude'],lat_origin:grid.lat_origin,lon_origin:grid.lon_origin,
      lat_step:-grid.step_deg,lon_step:grid.step_deg,units:'points',
      coverage:'Global modeled land scores, excluding display fills. Independent of city and viewport filters.'},
    table:{file:matrixFile,shape:[meta.record_count,keys.length],columns:keys,labels:meta.view+'.csv',
      precision:'Same row order as CSV. Numeric fields rounded to Float32 before lossless encoding. Use CSV for original numeric precision, exact population counts and text.'}
  };
  const guide=[
    '# GridFurl v1',
    'Both .gfz files can be opened directly after extraction. Keep metadata.json and SOURCES.txt with them. The Apache-2.0 license of the GridFurl software does not license the data.',
    viewer ? 'Extract the ZIP, open '+viewer.file+' in a browser, then select scores.gfz for the global map or '+matrixFile+' for the table. The viewer runs offline. It includes the original copyright and license notices.' :
      'The offline viewer was unavailable during export. Download it from the Comfort Earth export menu, open it locally and select scores.gfz to explore the map.',
    'The [GridFurl project](https://github.com/lisiqi1983/GridFurl) also provides command-line tools and Python bindings.',
    'CLI: gridfurl info scores.gfz. After installing the matching CLI, run gridfurl unpack scores.gfz scores.f32 to obtain little-endian Float32 samples in row-major order.',
    'scores.gfz is a global 0.25° score matrix with NaN outside the computed land mask. Zero is a valid score. The grid includes populated islands. A city combines multiple zones and may use a different elevation than its grid cell.',
    matrixFile+' follows '+meta.view+'.csv in the same order. metadata.json gives the numeric columns. The matrix is lossless relative to the Float32 input. Use CSV when full precision is needed.',
    'With NumPy and the GridFurl Python binding on your Python path, run python read_grid.py. To read a small region without decoding the complete matrix:',
    '```python\nimport gridfurl as gf\nwith gf.Reader("scores.gfz") as grid:\n    print(grid[340:345, 1012:1017])\n```',
    'At zero-based indices (row, col), latitude = 90 − 0.25 × row and longitude = −180 + 0.25 × col.'
  ].join('\n\n');
  const example=[
    '# SPDX-License-Identifier: MIT',"# MIT License\n#\n# Copyright (c) 2026 Global City Thermal Comfort contributors\n#\n# Permission is hereby granted, free of charge, to any person obtaining a copy\n# of this software and associated documentation files (the \"Software\"), to deal\n# in the Software without restriction, including without limitation the rights\n# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell\n# copies of the Software, and to permit persons to whom the Software is\n# furnished to do so, subject to the following conditions:\n#\n# The above copyright notice and this permission notice shall be included in all\n# copies or substantial portions of the Software.\n#\n# THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\n# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\n# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\n# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\n# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\n# SOFTWARE.",'','from pathlib import Path','import json','import numpy as np','import gridfurl as gf','',
    'base = Path(__file__).resolve().parent',
    'meta = json.loads((base / "metadata.json").read_text(encoding="utf-8"))',
    'spec = meta["gridfurl"]','print(meta["citation"])',
    'for key in ("map", "table"):',
    '    item = spec[key]',
    '    values = gf.decode((base / item["file"]).read_bytes())',
    '    assert list(values.shape) == item["shape"]',
    '    if key == "map":',
    '        print("Valid cells", np.isfinite(values).sum(), "Score range", np.nanmin(values), np.nanmax(values))',
    '    else:',
    '        print(dict(zip(item["columns"], values[0].tolist())))',''
  ].join('\n');
  return research(snap,[[matrixFile,null,files[1]],['scores.gfz',null,files[0]],
    ...(viewer?[[viewer.file,()=>[viewer.html]]]:[]),
    ['GRIDFURL.md',()=>[guide]],['read_grid.py',()=>[example]]]);
}
