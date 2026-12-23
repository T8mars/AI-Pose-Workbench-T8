import { previewImageSize } from './workPackRaster'
import { conserveMemory, runtimeSample, runtimeSettings, watchRuntime } from './runtimeHealth'

type Picture = { src:string; bytes:number; users:number; last:number; evict?:boolean }
type Job = { source:string; original?:Blob; key:string; edge:number; consumers:Set<(entry?:Picture)=>void> }
const ready = new Map<string,Picture>()
const jobs = new Map<string,Job>()
const queue:Job[]=[]
let running=0
let scheduled:ReturnType<typeof setTimeout>|undefined

export function previewUsage(){
  let bytes=0,active=0
  for(const item of ready.values()) {
    bytes+=item.bytes
    if(item.users)active+=item.bytes
  }
  return {bytes,active,count:ready.size,budget:Math.min(runtimeSettings().budget,conserveMemory()?16:Infinity)*1024**2}
}

function evict(key:string,entry:Picture){
  if(entry.users){entry.evict=true;return}
  ready.delete(key)
  URL.revokeObjectURL(entry.src)
}
function sweep(all=false){
  const usage=previewUsage()
  let bytes=usage.bytes
  const expiry=runtimeSettings().autoTrim?Date.now()-(conserveMemory()?12:90)*1000:0
  let ttl=Infinity
  for(const [key,p] of [...ready].sort((a,b)=>a[1].last-b[1].last)){
    if(p.users){if(all)p.evict=true;continue}
    if(all||p.evict||p.last<=expiry||bytes>usage.budget){
      evict(key,p);bytes-=p.bytes
    } else if(expiry) ttl=Math.min(ttl,p.last-expiry)
  }
  clearTimeout(scheduled)
  if(Number.isFinite(ttl)) scheduled=setTimeout(()=>sweep(),Math.max(100,ttl+5))
}
export function clearIdlePreviews(){sweep(true)}
export function forgetPreview(source:string){
  for(const edge of [240,400]){
    const key=edge+':'+source, entry=ready.get(key)
    if(entry)evict(key,entry)
  }
}
watchRuntime(()=>{
  const level=runtimeSample()?.pressure
  sweep(level==='critical'||(runtimeSettings().autoTrim&&(level==='trim'||level==='warning')))
})

// Only generate previews for local image data. Don't download a remote URL
// (including old CDN links) or render private images outside the view.
async function resize(job:Job){
  // An IndexedDB Blob is already available. Do not make a second download
  // and buffer just to read it back via its temporary object URL.
  const blob=job.original ?? await (await fetch(job.source,{credentials:'omit',redirect:'error'})).blob()
  if(!job.consumers.size)return
  const header=await previewImageSize(blob).catch(()=>undefined)
  if(!job.consumers.size)return
  const maxH=Math.floor(job.edge*1.45)
  const options:ImageBitmapOptions={resizeQuality:'medium'}
  if(header && (header.width>job.edge || header.height>maxH)) {
    if(header.height*job.edge>header.width*maxH) options.resizeHeight=maxH
    else options.resizeWidth=job.edge
  }
  // A missing header (e.g. AVIF or a large JPEG EXIF block) is not a reason to
  // enlarge an icon. Bound both axes again using the decoded orientation.
  const bitmap=await createImageBitmap(blob,options)
  try{
    if(!job.consumers.size)return
    const scale=Math.min(1,job.edge/bitmap.width,maxH/bitmap.height)
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(bitmap.width*scale))
    canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    try{
      const ctx=canvas.getContext('2d')
      if(!ctx)return
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const preview=await new Promise<Blob|null>(ok=>canvas.toBlob(ok,'image/webp',.86))
      if(preview&&job.consumers.size) return {
        src:URL.createObjectURL(preview),
        // Legacy/small data URIs also live in the map key, unlike Blob handles.
        bytes:preview.size+canvas.width*canvas.height*4+(job.source.startsWith('data:')?job.source.length*2:0),
        users:0,last:Date.now()
      }
    }finally{canvas.width=canvas.height=1}
  }finally{bitmap.close()}
}

function pump(){
  while(queue.length && running<(conserveMemory()?1:2)){
    const job=queue.shift()!
    if(!job.consumers.size){jobs.delete(job.key);continue}
    running++
    void resize(job).catch(()=>undefined).then(p=>{
      if(p){
        if(job.consumers.size)ready.set(job.key,p)
        else URL.revokeObjectURL(p.src)
      }
      for(const resolve of job.consumers)resolve(p)
      job.consumers.clear()
      jobs.delete(job.key); running--;sweep();pump()
    })
  }
}

export function acquireThumbnail(source:string,receive:(url:string)=>void,original?:Blob){
  const edge=conserveMemory()?240:400
  const key=edge+':'+source
  let held:Picture|undefined
  const consume=(p?:Picture)=>{
    held=p
    if(p){p.users++;p.last=Date.now()}
    receive(p?.src??source)
  }
  const existing=ready.get(key)
  const job=jobs.get(key)
  if(existing) consume(existing)
  else if(job)job.consumers.add(consume)
  else {
    const next={source,original,key,edge,consumers:new Set([consume])}
    jobs.set(key,next);queue.push(next);pump()
  }
  return ()=>{
    jobs.get(key)?.consumers.delete(consume)
    if(held){held.users--; held.last=Date.now();held=undefined;sweep()}
  }
}
