// ZIP32 for the fixed set of small export files. Process one sheet at a time.
// Compression is optional. Old browsers can open the same store-only ZIP.
const utf8=new TextEncoder();
const table=Uint32Array.from({length:256},(_,x)=>{
  for(let k=0;k<8;k++) x=x&1 ? (x>>>1)^0xedb88320 : x>>>1;
  return x>>>0;
});
function header(size,signature) {
  const h=new DataView(new ArrayBuffer(size));
  h.setUint32(0,signature,true);
  return h;
}
export async function archive(files,mime) {
  const local=[],central=[];
  let offset=0,centralSize=0;
  for(const [path,generate,binary] of files) {
    const name=utf8.encode(path);
    let checksum=-1, size=0, method=0, stream;
    if(!binary) try { stream=new CompressionStream('deflate-raw'); method=8; } catch {}
    const writer=stream?.writable.getWriter();
    const compressed=stream && new Response(stream.readable).blob();
    const parts=[];
    let tick=performance.now();
    for (const chunk of binary?[binary]:generate()) {
      const bytes=binary||utf8.encode(chunk);
      size+=bytes.length;
      for (let i=0;i<bytes.length;i++) checksum=(checksum>>>8)^table[(checksum^bytes[i])&255];
      if (writer) await writer.write(bytes);
      else parts.push(bytes);
      if(performance.now()-tick>24) {
        await new Promise(r=>setTimeout(r,0));
        tick=performance.now();
      }
    }
    if(writer) await writer.close();
    const payload=writer ? await compressed : new Blob(parts);
    const h=header(30,0x04034b50), d=header(46,0x02014b50);
    h.setUint16(4,20,true);
    h.setUint16(6,0x800,true);
    h.setUint16(8,method,true);
    h.setUint16(12,33,true); // 1980-01-01. Real timestamp is in the metadata.
    h.setUint32(14,~checksum,true);
    h.setUint32(18,payload.size,true);
    h.setUint32(22,size,true);
    h.setUint16(26,name.length,true);
    d.setUint16(4,20,true);
    new Uint8Array(d.buffer,6,26).set(new Uint8Array(h.buffer,4));
    d.setUint32(42,offset,true);
    local.push(h,name,payload);
    central.push(d,name);
    centralSize+=46+name.length;
    offset+=30+name.length+payload.size;
  }
  const end=header(22,0x06054b50);
  end.setUint16(8,files.length,true);
  end.setUint16(10,files.length,true);
  end.setUint32(12,centralSize,true);
  end.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:mime});
}

const blank=v=>v==null || (typeof v==='number' && !Number.isFinite(v));
function csvCell(v) {
  if (blank(v)) return '';
  if (typeof v==='number') return String(v);
  // CSV quoting alone does not stop spreadsheet formula evaluation.
  const text=String(v);
  const prefix=/^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text) ? "'" : '';
  return '"'+prefix+text.replaceAll('"','""')+'"';
}
export function* csv({fields,rows}) {
  yield '\ufeff'+fields.map(f=>f.key).join(',')+'\r\n';
  let buf='';
  for(const row of rows()) {
    buf+=row.map(csvCell).join(',')+'\r\n';
    if(buf.length>=65536) { yield buf; buf=''; }
  }
  if(buf) yield buf;
}
const xml=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels='http://schemas.openxmlformats.org/package/2006/relationships';
const type='application/vnd.openxmlformats-officedocument.spreadsheetml.';
const column=i=>(i>=26?column(Math.floor(i/26)-1):'')+String.fromCharCode(65+i%26);
function* sheet({fields,rows,wrap=false}) {
  const columns=fields.map((_,i)=>column(i));
  const widths=fields.map((f,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(f.width||Math.min(36,Math.max(16,f.label.length*1.8+3)))+'" customWidth="1"/>');
  yield '<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+widths.join('')+'</cols><sheetData>';
  let n=0;
  function line(row) {
    n++;
    let text='<row r="'+n+'"'+(n===1?' ht="25" customHeight="1"':wrap?' ht="90" customHeight="1"':'')+'>';
    for (let i=0;i<row.length;i++) {
      const v=row[i];
      if (blank(v)) continue;
      text+='<c r="'+columns[i]+n+'"';
      text+=typeof v==='number' ? '><v>'+v+'</v></c>' :
        ' s="'+(n===1?1:wrap?2:0)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';
    }
    return text+'</row>';
  }
  let buf=line(fields.map(f=>f.label));
  for(const row of rows()) {
    buf+=line(row);
    if(buf.length>=65536) { yield buf; buf=''; }
  }
  yield buf+'</sheetData><autoFilter ref="A1:'+columns.at(-1)+n+'"/></worksheet>';
}
export function workbook(tables) {
  const root='<Relationships xmlns="'+rels+'">';
  const files=[];
  const part=(name,str)=>files.push([name,()=>[str]]);
  let ct='<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';
  let wb='<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>', links=root;
  function override(path,kind) {ct+='<Override PartName="/xl/'+path+'" ContentType="'+type+kind+'+xml"/>'}
  function link(id,path,kind) {return '<Relationship Id="r'+id+'" Type="'+rel+'/'+kind+'" Target="'+path+'"/>'}
  override('workbook.xml','sheet.main');
  override('styles.xml','styles');
  links+=link(0,'styles.xml','styles');
  tables.forEach((t,i)=>{
    const id=i+1,path='worksheets/sheet'+id+'.xml';
    override(path,'worksheet');
    wb+='<sheet name="'+xml(t.name)+'" sheetId="'+id+'" r:id="r'+id+'"/>';
    links+=link(id,path,'worksheet');
    files.push(['xl/'+path,()=>sheet(t)]);
  });
  part('[Content_Types].xml',ct+'</Types>');
  part('_rels/.rels',root+link(1,'xl/workbook.xml','officeDocument')+'</Relationships>');
  part('xl/workbook.xml',wb+'</sheets></workbook>');
  part('xl/_rels/workbook.xml.rels',links+'</Relationships>');
  part('xl/styles.xml','<styleSheet xmlns="'+ns+'">'+
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'+
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF10534F"/><bgColor indexed="64"/></patternFill></fill></fills>'+
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="3"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>'+
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  return archive(files,type+'sheet');
}
