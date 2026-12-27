import { idbRead, idbUpdate } from './idbStorage'
import { portableWorkRaster, workImageSize } from './workPackRaster'
import { passedZip, type PassedFile } from './passedPhotos'

export const PROOF_BOOK='t8_contact_sheets_v1'
export const SHEET_SIZE=12
export const SHELF_LIFE=7*86400_000
export const MAX_SHEETS=32
const MAX=100*1024*1024
const PART=160*1024*1024
type Slot={key:string; digest:string}
export type Sheet={id:string; created:number; rows:Slot[]}
type Open=()=>boolean
const no=():never=>{throw Error('Invalid contact sheet')}
const sha=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)

export function readBook(raw:unknown,now=Date.now()):Sheet[]{
  if(!Array.isArray(raw))return []
  const window=raw.slice(0,MAX_SHEETS)
  return window.filter((sheet:Sheet)=>{
    if(!sheet||typeof sheet.id!=='string'||!/^S-[A-F0-9]{10}$/.test(sheet.id)||window.filter(s=>s?.id===sheet.id).length!==1||!Number.isSafeInteger(sheet.created)||
       now<sheet.created||now-sheet.created>=SHELF_LIFE||!Array.isArray(sheet.rows)||sheet.rows.length<1||
       sheet.rows.length>SHEET_SIZE||!sheet.rows.every(row=>row&&sha(row.key)&&sha(row.digest))||
       new Set(sheet.rows.map(s=>s.key)).size!==sheet.rows.length)return false
    return true
  })
}

export async function activeSheets(files:readonly PassedFile[]){
  const ids=new Set(await Promise.all(files.map(f=>fingerprint(f.key))))
  return readBook(await idbRead(PROOF_BOOK)).filter(s=>s.rows.every(slot=>ids.has(slot.key)))
}

export function codes(reply:string,sheet:Sheet,now=Date.now()){
  const tokens=reply.normalize('NFKC').toUpperCase().trim().split(/[\s，,、;；:：]+/)
  if(!readBook([sheet],now).length||!reply.trim()||reply.length>180)no()
  if(tokens[0]?.startsWith('S-')&&tokens.shift()!==sheet.id)no()
  if(!tokens.length||new Set(tokens).size!==tokens.length)no()
  const indices=tokens.map(token=>{
    if(!/^C\d\d$/.test(token))no()
    const i=Number(token.slice(1))-1
    if(i<0||i>=sheet.rows.length)no()
    return i
  })
  const reordered=indices.some((i,n)=>n>0&&i<indices[n-1])
  return {indices:indices.sort((a,b)=>a-b),reordered}
}

async function fingerprint(input:Blob|string){
  const bytes=typeof input==='string'?new TextEncoder().encode(input):await input.arrayBuffer()
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')
}

export async function savedSheet(sheet:Sheet){
  const book=readBook(await idbRead(PROOF_BOOK))
  if(!book.some(r=>r.id===sheet.id&&r.created===sheet.created&&JSON.stringify(r.rows)===JSON.stringify(sheet.rows)))no()
}

export async function registerSheet(sheet:Sheet,live:Open){
  await idbUpdate<Sheet[]>(PROOF_BOOK,raw=>{
    const book=readBook(raw)
    if(!live()||book.some(r=>r.id===sheet.id)||!readBook([sheet]).length)no()
    return [sheet,...book].slice(0,MAX_SHEETS)
  })
}

/** Bind the selection to stable local asset keys, never the sort order.
 * Before returning originals, recheck both membership and exact content. */
export async function matchingFiles(files:readonly PassedFile[],sheet:Sheet){
  const keys=await Promise.all(files.map(file=>fingerprint(file.key)))
  return sheet.rows.map(slot=>{
    const pos=keys.indexOf(slot.key)
    if(pos<0||keys.lastIndexOf(slot.key)!==pos)no()
    return files[pos]
  })
}
async function read(file:PassedFile,live:Open){
  if(!live()||file.size>MAX)no()
  const blob=await file.read(live)
  if(!live()||blob.size!==file.size)no()
  return blob
}
export function verifiedPicks(sheet:Sheet,ordered:readonly PassedFile[],indices:readonly number[]){
  if(!readBook([sheet]).length||!indices.length||new Set(indices).size!==indices.length||
      indices.some(i=>!Number.isInteger(i)||i<0||i>=sheet.rows.length))no()
  return indices.map(index=>{
    const file=ordered[index],slot=sheet.rows[index]
    if(!file||!slot)no()
    return {...file,read:async(live:Open=()=>true)=>{
      if(await fingerprint(file.key)!==slot.key)no()
      const blob=await read(file,live)
      if(!live()||await fingerprint(blob)!==slot.digest)no()
      return blob
    }}
  })
}

export function code(i:number){return 'C'+String(i+1).padStart(2,'0')}

// One small flattened JPEG per page. No original names, task IDs or history.
export async function proofPage(files:readonly PassedFile[],live:Open,prior?:{id:string;indices:number[]}){
  if(!files.length||files.length>SHEET_SIZE||new Set(files.map(f=>f.key)).size!==files.length)no()
  const sheet:Sheet={id:prior?.id??'S-'+crypto.randomUUID().replaceAll('-','').slice(0,10).toUpperCase(),created:Date.now(),rows:[]}
  const canvas=document.createElement('canvas')
  const cols=Math.min(files.length,3)
  canvas.width=cols*332+24
  canvas.height=Math.ceil(files.length/cols)*368+94
  const ctx=canvas.getContext('2d')
  if(!ctx)throw Error()
  try{
    ctx.fillStyle='#f2f3f0'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.fillStyle='#183831'
    ctx.font='bold 25px monospace'
    ctx.fillText(sheet.id,24,47)
    ctx.font='13px sans-serif'
    ctx.fillText('T8    /    CONTACT SHEET    ·    '+files.length,24,69)
    for(const [i,file] of files.entries()){
      const blob=await read(file,live)
      const size=await workImageSize(blob,false,MAX)
      sheet.rows.push({key:await fingerprint(file.key),digest:await fingerprint(blob)})
      const image=await createImageBitmap(blob)
      try{
        if(!live()||image.width*image.height!==size.width*size.height||image.width>8192||image.height>8192)no()
        const x=24+(i%cols)*332,y=88+Math.floor(i/cols)*368
        const factor=Math.min(308/image.width,300/image.height)
        ctx.fillStyle='#fff';ctx.fillRect(x,y,308,346)
        ctx.drawImage(image,x+(308-image.width*factor)/2,y+(300-image.height*factor)/2,image.width*factor,image.height*factor)
        ctx.fillStyle='#183831';ctx.font='bold 24px monospace'
        ctx.fillText(code(prior?.indices[i]??i),x+132,y+332)
      }finally{image.close()}
    }
    const blob=await new Promise<Blob>((ok,fail)=>canvas.toBlob(b=>b?ok(b):fail(Error()),'image/jpeg',0.87))
    if(!live())no()
    return {sheet,blob}
  }finally{canvas.width=canvas.height=1}
}

/** Encode in sequence; limit actual PNG bytes rather than trusting JPEG sizes.
 * Never fall back to an original. Download is always a separate explicit action. */
export async function sharePart(files:readonly PassedFile[],live:Open){
  const prepared:PassedFile[]=[]
  let bytes=0
  for(const file of files){
    const original=await read(file,live)
    const {blob}=await portableWorkRaster(original,false,MAX)
    if(!live())no()
    if(bytes+blob.size+512>PART)break
    bytes+=blob.size+512
    prepared.push({key:file.key,stem:file.stem,size:blob.size,read:async()=>blob})
    if(prepared.length===24)break
  }
  if(!prepared.length)no()
  return {count:prepared.length,zip:await passedZip(prepared,live)}
}
