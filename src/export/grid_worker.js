import {encodeMatrix} from './writer.js';
import {open} from '../../vendor/gridfurl/0.1.0/gridfurl.mjs';

// Use the compiled module already in the page. Never ship an unverified file.
self.onmessage=({data:{module,arrays}})=>{
  try {
    const files=arrays.map(({values,rows,cols,byColumn})=>{
      const file=encodeMatrix(values,rows,cols,byColumn);
      const decoder=open(module,file);
      if(decoder.rank!==2 || decoder.shape[1]!==rows || decoder.shape[2]!==cols || decoder.maxError!==0)
        throw Error('GridFurl dimensions');
      const source=new Uint32Array(values.buffer),decoded=new Uint32Array(decoder.decode().buffer);
      if(source.length!==decoded.length) throw Error('GridFurl length');
      for(let i=0;i<source.length;i++) if(source[i]!==decoded[i]) throw Error('GridFurl sample '+i);
      return file;
    });
    self.postMessage({files},files.map(f=>f.buffer));
  } catch(e) {self.postMessage({error:e.message})}
};
