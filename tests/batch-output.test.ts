import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { createBatchOutputStore, registerBatchOutput } from '../electron/batch-output.mjs'
import { chooseBatchFolder,folderKey,writeBatchImage,type BatchOutput } from '../src/lib/batchDisk'
import { changedPrivacy, type PrivacyMarks } from '../src/lib/manualPrivacy'
import type { SeedanceBatch } from '../src/lib/seedanceBatch'
import type { GenerationHistoryItem } from '../src/types/gallery'
import { EventEmitter } from 'node:events'

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const safe=async()=>({safeMode:true,marks:{} as PrivacyMarks})
const make=()=>({id:randomUUID(),snapshot:{recipe:{portrait:null,costume:null,pose:null}},items:Array.from({length:100},(_,i)=>({
  id:randomUUID(),exposure:{copy:1,round:i+1},status:'done',
}))} as SeedanceBatch)
const image=(batch:SeedanceBatch,i:number)=>({id:batch.items[i].id,batchId:batch.id,imageUrl:png,prompt:'private prompt'}) as GenerationHistoryItem

test('100 true filesystem writes, #81 injected ENOSPC, restart audit, save-only retry and no overwrite',async t=>{
  const root=await mkdtemp(join(tmpdir(),'t8-output-check-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const profile=join(root,'profile')
  const batch=make()
  let store=createBatchOutputStore(profile)
  let diskFull=true
  const desktop={
    choose:(request)=>store.choose(root,request),
    stage:input=>diskFull&&input.id===batch.items[80].id?Promise.resolve({error:'ENOSPC'}):store.stage(input),
    publish:h=>store.publish(h),cancel:h=>store.cancel(h),
  } as BatchOutput
  batch.folder=await chooseBatchFolder(batch,desktop)
  const key=folderKey(batch)
  const dir=await store.directory(key)
  for(const [i,job] of batch.items.entries()){
    const state=await writeBatchImage(batch,job,image(batch,i),safe,desktop)
    assert.equal(state,i===80?'full':'saved')
  }
  assert.equal((await readdir(dir)).length,99)
  assert.equal((await store.audit(key)).verified.length,99)
  await store.dispose()
  store=createBatchOutputStore(profile)
  diskFull=false
  const retry=()=>writeBatchImage(batch,batch.items[80],image(batch,80),safe,desktop)
  assert.equal(await retry(),'saved')
  assert.equal(await retry(),'saved')
  const names=await readdir(dir)
  assert.equal(names.length,100)
  assert.ok(names.every(n=>/^R\d{3}-01\.png$/.test(n)))
  assert.deepEqual((await store.audit(key)).verified,batch.items.map(row=>row.id))
  assert.deepEqual(await readFile(join(dir,'R081-01.png')),Buffer.from(png.split(',')[1],'base64'))
  await writeFile(join(dir,'R081-01.png'),'do not replace')
  assert.equal(await retry(),'missing')
  assert.equal(await readFile(join(dir,'R081-01.png'),'utf8'),'do not replace')
  assert.equal((await store.audit(key)).verified.length,99)
  await assert.rejects(store.stage({...key,id:'../different',data:new Uint8Array(10)}))
  await assert.rejects(store.directory({...key,batchId:randomUUID()}))
  await assert.rejects(store.directory({...key,token:'../../unknown'}))
  await assert.rejects(store.stage({...key,id:batch.items[1].id,data:Buffer.from('<svg>invalid file</svg>')}))
  assert.equal((await readdir(dir)).length,100)
  const vault=join(profile,'t8-output-v1')
  for(const name of await readdir(vault))assert.doesNotMatch(await readFile(join(vault,name),'utf8'),/prompt|base64|http:|apiKey/)
})

test('detailed catalog separates missing photo, changed file and absent receipt without revealing paths',async t=>{
  const root=await mkdtemp(join(tmpdir(),'t8-output-catalog-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const profile=join(root,'profile')
  const store=createBatchOutputStore(profile)
  const batch=make()
  batch.items=batch.items.slice(0,4)
  const desktop={ choose:q=>store.choose(root,q),stage:q=>store.stage(q),publish:h=>store.publish(h),
    cancel:h=>store.cancel(h) } as BatchOutput
  batch.folder=await chooseBatchFolder(batch,desktop)
  const key=folderKey(batch)
  const dir=await store.directory(key)
  for(const [i,job] of batch.items.entries())assert.equal(await writeBatchImage(batch,job,image(batch,i),safe,desktop),'saved')
  await rm(join(dir,'R001-01.png'))
  const changed=await readFile(join(dir,'R002-01.png'))
  changed[changed.length-1]^=1
  await writeFile(join(dir,'R002-01.png'),changed)
  await rm(join(profile,'t8-output-v1',key.token+'-'+batch.items[2].id+'.receipt'))
  const items=batch.items.map((it,i)=>({id:it.id,round:i+1,copy:1}))
  const result=await store.catalog({...key,items,details:true})
  assert.deepEqual(result.verified.map(p=>p.id),[items[3].id])
  assert.deepEqual(result.unavailable,['missing','changed','receipt'].map((reason,i)=>({...items[i],reason})))
  assert.deepEqual(await store.catalog({...key,items}),{verified:result.verified})
  assert.deepEqual(await store.catalog({...key,items:[{...items[0],copy:2},{id:randomUUID(),round:5,copy:1}],details:true}),
    {verified:[],unavailable:[]})
  await store.dispose()
})

test('creation requires native picker, trusted top-level studio only, failure does not expose local paths',async()=>{
  const events:Record<string,Function>={}
  const contents=Object.assign(new EventEmitter(),{mainFrame:{url:'https://test.invalid/studio'}})
  let count=0
  registerBatchOutput({window:{webContents:contents},profile:tmpdir(),dialog:{showOpenDialog:()=>{count++;return {canceled:true}}},
    shell:{},ipcMain:{handle:(name:string,f:Function)=>events[name]=f},isLocal:(url:string)=>url.startsWith('http://127.0.0.1:4273/')})
  const choose=events['batch-output:choose']
  const trusted={sender:contents,senderFrame:contents.mainFrame}
  assert.deepEqual(await choose(trusted,{}),{error:'INVALID'})
  contents.mainFrame.url='http://127.0.0.1:4273/studio'
  assert.deepEqual(await choose({...trusted,senderFrame:{...contents.mainFrame}},{}),{error:'INVALID'})
  assert.deepEqual(await choose(trusted,{}),{cancelled:true})
  assert.equal(count,1)
  contents.emit('destroyed')
})

test('no private raster, reference or URL export, recheck privacy after staging before commit',async()=>{
  const batch=make()
  batch.folder={token:randomUUID(),folder:'T8-test'}
  const job=batch.items[0], row=image(batch,0)
  const log:string[]=[]
  let marks:PrivacyMarks={}
  const desktop={
    stage:async(input)=>{
      assert.deepEqual(Object.keys(input).sort(),['batchId','data','id','token'])
      log.push('stage')
      marks=changedPrivacy({},'job',job.id,true)
      return {handle:'ID'}
    },
    cancel:async()=>log.push('cancel'),
    publish:async()=>{log.push('publish');return {saved:true}},
  } as unknown as BatchOutput
  assert.equal(await writeBatchImage(batch,job,{...row,privateLocal:true},safe,desktop),'excluded')
  assert.equal(await writeBatchImage(batch,job,{...row,batchId:randomUUID()},safe,desktop),'excluded')
  assert.equal(await writeBatchImage(batch,job,{...row,imageUrl:'https://example.invalid/not-fetched'},safe,desktop),'missing')
  assert.deepEqual(log,[])
  assert.equal(await writeBatchImage(batch,job,row,async()=>({safeMode:false,marks}),desktop),'excluded')
  assert.deepEqual(log,['stage','cancel'])
  batch.snapshot.recipe.privateLocal=true
  assert.equal(await writeBatchImage(batch,job,row,safe,desktop),'excluded')
  assert.deepEqual(log,['stage','cancel'])
})
