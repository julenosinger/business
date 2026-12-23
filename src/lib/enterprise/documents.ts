import { csv, limits, type Sheet } from './sheet'
import { sha } from './actions'

export interface Attachment { id:string; name:string; format:string; size:number; text:string; sheets:Sheet[] }
const utf8=(b:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(b)
const elements=(root:Document|Element,tag:string)=>Array.from(root.getElementsByTagNameNS('*',tag))
function xml(s:string){
  if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(s))throw Error('active')
  const doc=new DOMParser().parseFromString(s,'application/xml')
  if(elements(doc,'parsererror').length)throw Error('format')
  return doc
}
function plain(s:string){
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)||/^\s*<(?:!doctype|html|script|svg|\?xml)/i.test(s))throw Error('format')
  if(s.length>limits.text)throw Error('limit')
  return s
}
async function office(b:Uint8Array<ArrayBuffer>,format:string){
  if(b[0]!==80||b[1]!==75||b[2]!==3||b[3]!==4)throw Error('format')
  const {ZipReader,Uint8ArrayReader}=await import('@zip.js/zip.js')
  const archive=new ZipReader(new Uint8ArrayReader(b),{useWebWorkers:false})
  const docs=new Map<string,Document>(),seen=new Set<string>()
  let actual=0,declared=0
  try{
    for await(const entry of archive.getEntriesGenerator()){
      const path=entry.filename
      if(seen.has(path)||seen.size>=180||entry.encrypted||/(?:^|\/)\.\.(?:\/|$)|\\|^\/|vbaProject|embeddings\/|activeX\/|externalLinks\/|\.bin$/i.test(path))throw Error('active')
      seen.add(path); declared+=entry.uncompressedSize
      if(declared>limits.expanded)throw Error('limit')
      if(entry.directory||!/(?:\.rels$|^\[Content_Types\]\.xml$|^word\/document\.xml$|^xl\/(?:sharedStrings|styles|workbook|worksheets\/sheet\d+)\.xml$)/.test(path))continue
      const decoder=new TextDecoder('utf-8',{fatal:true})
      let value=''
      await entry.getData(new WritableStream<Uint8Array>({write(chunk){actual+=chunk.length;if(actual>limits.expanded)throw Error('limit');value+=decoder.decode(chunk,{stream:true})}}),{checkSignature:true,useWebWorkers:false})
      const doc=xml(value+decoder.decode())
      if(path.endsWith('.rels')&&elements(doc,'Relationship').some(r=>r.getAttribute('TargetMode')?.toLowerCase()==='external'||/^\w+:|^\/\//.test(r.getAttribute('Target')??'')))throw Error('active')
      if(path==='[Content_Types].xml'&&/macroEnabled|vbaProject/i.test(value))throw Error('active')
      docs.set(path,doc)
    }
  }finally{await archive.close()}
  const types=docs.get('[Content_Types].xml')
  if(!types)throw Error('format')
  const hasPart=(name:string)=>elements(types,'Override').some(o=>o.getAttribute('PartName')==='/'+name)
  if(format==='docx'){
    const doc=docs.get('word/document.xml')
    if(!doc||!hasPart('word/document.xml')||doc.documentElement.localName!=='document')throw Error('format')
    if(['instrText','fldSimple','altChunk','object'].some(k=>elements(doc,k).length))throw Error('active')
    return {text:plain(elements(doc,'p').map(p=>elements(p,'t').map(t=>t.textContent).join('')).join('\n')),sheets:[]}
  }
  const book=docs.get('xl/workbook.xml'),rels=docs.get('xl/_rels/workbook.xml.rels')
  if(!book||!rels||!hasPart('xl/workbook.xml'))throw Error('format')
  const shared=docs.get('xl/sharedStrings.xml')
  const strings=shared?elements(shared,'si').map(si=>elements(si,'t').map(t=>t.textContent).join('')):[]
  const styles=docs.get('xl/styles.xml'),formats=new Map(styles?elements(styles,'numFmt').map(el=>[el.getAttribute('numFmtId'),el.getAttribute('formatCode')]):[])
  const cellFormats=styles?elements(styles,'cellXfs')[0]?.children:undefined
  const sheets:Sheet[]=[]
  let totalRows=0
  for(const tab of elements(book,'sheet')){
    if(sheets.length>=16)throw Error('limit')
    const rel=elements(rels,'Relationship').find(r=>r.getAttribute('Id')===tab.getAttribute('r:id'))
    const target=rel?.getAttribute('Target')??'',path=target.startsWith('/xl/')?target.slice(1):'xl/'+target
    if(!/^xl\/worksheets\/sheet\d+\.xml$/.test(path))throw Error('format')
    const doc=docs.get(path)
    if(!doc)throw Error('format')
    if(elements(doc,'f').length)throw Error('active')
    const rows:string[][]=[]
    for(const row of elements(doc,'row')){
      const values:string[]=[]
      for(const cell of elements(row,'c')){
        const m=/^([A-Z]{1,3})[1-9]\d*$/.exec(cell.getAttribute('r')??'')
        if(!m)throw Error('format')
        const index=[...m[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1
        if(index>=limits.columns||values[index]!==undefined)throw Error('limit')
        const type=cell.getAttribute('t'),value=elements(cell,'v')[0]?.textContent??''
        let display=value
        if(type==='s'){if(!/^\d+$/.test(value)||strings[Number(value)]===undefined)throw Error('format');display=strings[Number(value)]}
        else if(type==='inlineStr')display=elements(cell,'t').map(t=>t.textContent).join('')
        else if(type&&type!=='n'&&type!=='str')throw Error('format')
        else if(cell.hasAttribute('s')){
          const fmt=cellFormats?.item(Number(cell.getAttribute('s')))?.getAttribute('numFmtId')
          const mask=formats.get(fmt??null)
          if(mask&&/^0{2,64}$/.test(mask)&&/^\d+$/.test(value))display=value.padStart(mask.length,'0')
          else if(fmt&&!['0','1','2','3','4','49'].includes(fmt))throw Error('format')
        }
        if(display.length>limits.cell)throw Error('limit')
        values[index]=display
      }
      if(values.some(v=>v.trim())){rows.push(Array.from(values,v=>v??''));if(++totalRows>limits.rows+16||rows.length>limits.rows+1)throw Error('limit')}
    }
    sheets.push({name:tab.getAttribute('name')??'',rows})
  }
  if(!sheets.length)throw Error('format')
  return {text:'',sheets}
}
async function pdf(b:Uint8Array<ArrayBuffer>){
  if(!utf8(b.slice(0,5)).startsWith('%PDF-'))throw Error('format')
  const [lib,{default:url}]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
  lib.GlobalWorkerOptions.workerSrc=url
  const task=lib.getDocument({data:b,useWorkerFetch:false,useWasm:false,useSystemFonts:false,disableFontFace:true,stopAtErrors:true,isOffscreenCanvasSupported:false,verbosity:0})
  let timeout:ReturnType<typeof setTimeout>|undefined
  try{return await Promise.race([new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('limit')),10000)}),(async()=>{
    const doc=await task.promise
    if(doc.numPages>50)throw Error('limit')
    let text=''
    for(let page=1;page<=doc.numPages;page++){
      const p=await doc.getPage(page),reader=(p.streamTextContent() as ReadableStream<import('pdfjs-dist/types/src/display/api').TextContent>).getReader()
      for(;;){const {done,value}=await reader.read();if(done)break;for(const item of value.items){if('str' in item)text+=item.str+(item.hasEOL?'\n':' ');if(text.length>limits.text)throw Error('limit')}}
      text+='\n';p.cleanup()
    }
    if(!text.trim())throw Error('document')
    return {text:plain(text.trim()),sheets:[]}
  })()])}finally{clearTimeout(timeout);await task.destroy()}
}
export async function extract(file:File):Promise<Attachment>{
  if(!file.size||file.size>limits.bytes||file.name.length>128)throw Error('limit')
  const format=file.name.toLowerCase().split('.').pop()??''
  if(!['csv','txt','xlsx','docx','pdf'].includes(format))throw Error('format')
  const bytes=new Uint8Array(await file.arrayBuffer()),id=await sha(bytes)
  let content:{text:string;sheets:Sheet[]}
  if(format==='xlsx'||format==='docx')content=await office(bytes,format)
  else if(format==='pdf')content=await pdf(bytes)
  else {const s=plain(utf8(bytes));if(!s.trim()||s.startsWith('%PDF-'))throw Error('format');content=format==='csv'?{text:'',sheets:[{name:'CSV',rows:csv(s)}]}:{text:s,sheets:[]}}
  return {id,name:file.name,format,size:file.size,...content}
}
