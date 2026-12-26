// The renderer never supplies paths, filenames or extensions. A native folder
// picker creates a fresh, per-batch capability. Persist only the file manifest
// in the profile, not recipe snapshots, prompts, provider handles or credentials.
import { randomUUID, createHash } from 'node:crypto'
import { createReadStream, constants } from 'node:fs'
import { mkdir, open, readFile, link, copyFile, unlink, realpath, lstat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'

const uuid = s => typeof s==='string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(s)
const requireThat = (ok, code='INVALID') => {if (!ok)throw Object.assign(new Error('Batch folder operation failed'),{code})}
const MAX_BYTES=40*1024*1024
const hex=data=>createHash('sha256').update(data).digest('hex')

function imageType(bytes) {
  const ascii=(start,end)=>bytes.toString('ascii',start,end)
  if (bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a') return 'png'
  if (bytes[0]===255&&bytes[1]===216&&bytes[2]===255) return 'jpg'
  if (ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP') return 'webp'
  if (['GIF87a','GIF89a'].includes(ascii(0,6)))return 'gif'
  if (ascii(4,8)==='ftyp'&&/avif|avis/.test(ascii(8,64)))return 'avif'
  requireThat(false,'FORMAT')
}
async function exclusive(path, data) {
  const handle=await open(path,'wx',0o600)
  try {
    await handle.writeFile(data)
    await handle.sync()
  } catch (e) {
    await handle.close().catch(()=>{})
    await unlink(path).catch(()=>{})
    throw e
  }
  await handle.close()
}
async function verify(path,receipt) {
  const stat=await lstat(path)
  requireThat(stat.isFile() && !stat.isSymbolicLink() && stat.size===receipt.size && stat.size<=MAX_BYTES,'CONFLICT')
  const sha=createHash('sha256')
  for await(const part of createReadStream(path))sha.update(part)
  requireThat(sha.digest('hex')===receipt.sha,'CONFLICT')
}
function cleanItems(items) {
  requireThat(Array.isArray(items)&&items.length>0&&items.length<=800)
  const seen=new Set(), names=new Set()
  return items.map(({id,round,copy})=>{
    requireThat(uuid(id) && !seen.has(id) && Number.isInteger(round) && round>=1 && round<=800 &&
      Number.isInteger(copy) && copy>=1 && copy<=8 && !names.has(round+':'+copy))
    seen.add(id);names.add(round+':'+copy)
    return {id,round,copy}
  })
}
function filename(item,ext) {
  requireThat(['png','jpg','gif','avif','webp'].includes(ext))
  return 'R'+String(item.round).padStart(3,'0')+'-'+String(item.copy).padStart(2,'0')+'.'+ext
}
const folderName=token=>'T8-'+token.slice(0,12)
const errorCode=e=>['ENOSPC','CONFLICT','FORMAT','ENOENT','EPERM','EACCES','VOLUME','BUSY','INVALID'].includes(e?.code)?e.code:'IO'

export function createBatchOutputStore(profile) {
  const vault=join(profile,'t8-output-v1')
  const waiting=new Map()
  const manifest=token=>join(vault,token+'.json')
  const readReceipt=(token,id)=>join(vault,token+'-'+id+'.receipt')
  async function choose(parent,request) {
    requireThat(uuid(request?.batchId) && typeof parent==='string' && isAbsolute(parent))
    const items=cleanItems(request.items)
    const token=randomUUID(), folder=folderName(token)
    const dir=join(await realpath(parent),folder)
    await mkdir(vault,{recursive:true})
    await mkdir(dir)
    const stat=await lstat(dir,{bigint:true})
    const canonical=await realpath(dir)
    requireThat(stat.isDirectory()&&!stat.isSymbolicLink()&&basename(canonical)===folder)
    await exclusive(manifest(token),JSON.stringify({batchId:request.batchId,items,dir:canonical,ino:String(stat.ino),dev:String(stat.dev)}))
    return {token,folder}
  }
  async function load(request) {
    const {token,batchId}=request
    requireThat(uuid(token)&&uuid(batchId))
    const info=JSON.parse(await readFile(manifest(token),'utf8'))
    const {dir}=info
    requireThat(info.batchId===batchId&&isAbsolute(dir)&&basename(dir)===folderName(token))
    const stat=await lstat(dir,{bigint:true})
    requireThat(stat.isDirectory() && !stat.isSymbolicLink() && await realpath(dir)===dir &&
      String(stat.ino)===info.ino && String(stat.dev)===info.dev,'VOLUME')
    return {token,dir,items:cleanItems(info.items)}
  }
  async function stage(request) {
    const {token,dir,items}=await load(request)
    const item=items.find(row=>row.id===request.id)
    requireThat(item&&request.data instanceof Uint8Array&&request.data.length>8&&request.data.length<=MAX_BYTES,'FORMAT')
    requireThat(waiting.size<4,'BUSY')
    const bytes=Buffer.from(request.data)
    const receipt={ext:imageType(bytes),size:bytes.length,sha:hex(bytes)}
    const handle=randomUUID()
    const part=join(dir,'.'+handle+'.part')
    const dest=join(dir,filename(item,receipt.ext))
    // A committed filename can never switch format, even after an app restart.
    const ledger=readReceipt(token,item.id)
    try{
      const old=JSON.parse(await readFile(ledger,'utf8'))
      requireThat(old.ext===receipt.ext&&old.sha===receipt.sha&&old.size===receipt.size,'CONFLICT')
    }catch(e){if(e.code!=='ENOENT')throw e}
    await exclusive(part,bytes)
    try {
      await verify(part,receipt)
      const timer=setTimeout(()=>void cancel(handle),60000)
      timer.unref?.()
      waiting.set(handle,{part,dest,receipt,ledger,token,batchId:request.batchId,timer})
      return {handle}
    } catch(e){await unlink(part).catch(()=>{});throw e}
  }
  async function cancel(handle) {
    const pending=waiting.get(handle)
    if(pending){
      waiting.delete(handle)
      clearTimeout(pending.timer)
      await unlink(pending.part).catch(()=>{})
    }
    return {}
  }
  async function publish(handle) {
    const pending=waiting.get(handle)
    requireThat(pending)
    const {part,dest,receipt,ledger,timer}=pending
    waiting.delete(handle)
    clearTimeout(timer)
    try {
      await load(pending)
      await verify(part,receipt)
      try{await exclusive(ledger,JSON.stringify(receipt))}catch(e){
        if(e.code!=='EEXIST')throw e
        requireThat(await readFile(ledger,'utf8')===JSON.stringify(receipt),'CONFLICT')
      }
      let duplicate=false
      try{
        try{await link(part,dest)}catch(e){
          if(!['EPERM','ENOTSUP','ENOSYS','EXDEV','EINVAL'].includes(e.code))throw e
          // Filesystems without hard links must still reject an existing name.
          await copyFile(part,dest,constants.COPYFILE_EXCL)
        }
      }catch(e){
        if(e.code!=='EEXIST')throw e
        duplicate=true
      }
      await verify(dest,receipt)
      return {saved:true,duplicate,sha:receipt.sha}
    }finally{await unlink(part).catch(()=>{})}
  }
  async function audit(request) {
    const {dir,token,items}=await load(request)
    const verified=[]
    for(const item of items) {
      try {
        const receipt=JSON.parse(await readFile(readReceipt(token,item.id),'utf8'))
        await verify(join(dir,filename(item,receipt.ext)),receipt)
        verified.push(item.id)
      }catch(e){if(!['ENOENT','CONFLICT'].includes(e.code))throw e}
    }
    return {verified}
  }
  async function dispose(){await Promise.all([...waiting.keys()].map(cancel))}
  return {choose,stage,cancel,publish,audit,directory:async request=>(await load(request)).dir,dispose}
}

export function registerBatchOutput({ipcMain,dialog,shell,window,profile,isLocal}) {
  const store=createBatchOutputStore(profile)
  const contents=window.webContents
  let picking=false
  const trusted=e=>e.sender===contents && e.senderFrame===contents.mainFrame &&
    isLocal(e.senderFrame?.url) && new URL(e.senderFrame.url).pathname!=='/setup.html'
  const actions={
    choose:async (request,event)=>{
      requireThat(!picking && new URL(event.senderFrame.url).pathname==='/studio','BUSY')
      picking=true
      try{
        const choice=await dialog.showOpenDialog(window,{title:'为这批成片选择保存位置（会新建独立文件夹）',properties:['openDirectory','createDirectory']})
        if(choice.canceled || !choice.filePaths[0])return {cancelled:true}
        requireThat(trusted(event))
        return await store.choose(choice.filePaths[0],request)
      }finally{picking=false}
    },
    stage:store.stage, publish:store.publish, cancel:store.cancel, audit:store.audit,
    reveal:async request=>{
      requireThat(!(await shell.openPath(await store.directory(request))),'VOLUME')
      return {ok:true}
    },
  }
  for(const [name,invoke] of Object.entries(actions)){
    ipcMain.handle('batch-output:'+name,async (event,input)=>{
      if(!trusted(event))return {error:'INVALID'}
      try{return await invoke(input,event)}catch(e){return {error:errorCode(e)}}
    })
  }
  contents.on('render-process-gone',()=>void store.dispose())
  contents.once('destroyed',()=>void store.dispose())
}
