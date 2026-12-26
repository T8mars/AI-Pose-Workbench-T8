import assert from 'node:assert/strict'
import test from 'node:test'
import { snapshotGeneration } from '../src/lib/generationSnapshot'
import { continuationChanges, resumeRows, shootSignature, shootStatus, takenRounds } from '../src/lib/shootProgress'
import { appendBatch, authorizeBatchItems, authorizedQueueIds, createPhotoBatch, holdSerialAfter,
  newSubmissionLimit, serialPrefix, skipUnsent, type SeedanceBatch, type SeedanceQueue } from '../src/lib/seedanceBatch'
import type { ApiConfig, RecipeState } from '../src/types/gallery'
import type { PhotoSettings } from '../src/lib/photoSeries'

const config={activeProvider:'runninghub-cn',providers:{'runninghub-cn':{model:'test',apiKey:'not-an-actual-key'}}} as ApiConfig
const recipe={portrait:null,costume:null,pose:null,extraImages:[]} as RecipeState
const rows=Array.from({length:20},(_,i)=>({recipe,selected:true,queued:false,pinned:false,note:'test '+i}))
const signature=(copies:number)=>shootSignature(config,{copies,serial:true,seed:1234} as PhotoSettings,'not in the receipt',rows)
const make=(first=1,count=4,copies=1,maxNew?:number,revision=0,hold=false)=>createPhotoBatch({
  serial:true,hold,title:'shoot',maxNew,
  shoot:{planId:'trial',rounds:20,copies,revision,signature:signature(copies)},
  rows:Array.from({length:count*copies},(_,i)=>({label:'sample',prompt:'only in the snapshot',recipe,
    exposure:{round:first+Math.floor(i/copies),copy:i%copies+1}})),
},(r,p)=>snapshotGeneration(r,config,p))
const queue=(batch:SeedanceBatch)=>appendBatch({paused:false,batches:[]},batch,false)

test('opening a saved pre-trial card after restart selects 16 of 20, with differences only on the remaining rounds',async()=>{
  const trial=await make()
  const original=structuredClone(rows)
  const saved=queue(trial)
  trial.items.forEach(row=>{ row.status='done';row.resultId=row.id })
  const disk:SeedanceQueue=structuredClone(saved)
  const progress=disk.shoots!.trial
  const merged=resumeRows(original,progress)
  assert.equal(merged.filter(x=>x.selected).length,16)
  assert.equal(merged.findIndex(x=>x.selected),4)
  assert.deepEqual(shootStatus(progress,disk.batches),{planned:4,done:4,pending:0,attention:0,archived:0})
  assert.doesNotMatch(JSON.stringify(progress),/not-an-actual-key|only in the snapshot|not in the receipt/)
  assert.equal(continuationChanges(progress,signature(1)),'')
  assert.match(continuationChanges(progress,signature(2)),/每轮张数/)
  const next=appendBatch(disk,await make(5,16,2,undefined,1),false)
  assert.equal(takenRounds(next.shoots!.trial).size,20)
  assert.equal(next.batches[1].items.length,32)
  assert.equal(next.batches[0].items.length,4)
  assert.equal(resumeRows(rows,next.shoots!.trial).filter(x=>x.selected).length,0)
  // The first batch can age out of the 20 recent batches without losing the claim.
  assert.equal(shootStatus(next.shoots!.trial,next.batches.slice(1)).archived,4)
  assert.throws(()=>appendBatch({...disk,batches:[]},trial,false),/其他窗口/)
  assert.throws(()=>appendBatch({...disk,batches:[]},next.batches[1],false,{...disk,pauseEpoch:1}),/暂停状态/)
  const overlap=await make(4,1,1,undefined,1)
  assert.throws(()=>appendBatch(disk,overlap,false),/已入队/)
})

test('serial cap counts copies, not rounds; no transfer on skip, no grants after restart/421 or uncertain receipt',async()=>{
  for(const bad of ['-2','0','1e1','2.2','801','0x4'])assert.equal(newSubmissionLimit(bad),null)
  assert.equal(newSubmissionLimit(''),undefined)
  await assert.rejects(make(1,4,2,0))
  const batch=await make(1,4,2,3)
  const disk=queue(batch)
  const grant=batch.items[0].confirmation!
  const live=new Set([grant])
  assert.equal(authorizedQueueIds(disk,live).size,3)
  assert.equal(authorizedQueueIds(structuredClone(disk),new Set()).size,0)
  assert.deepEqual(batch.items[2].exposure,{round:2,copy:1})
  batch.items[0]=skipUnsent(batch.items[0])
  assert.equal(authorizedQueueIds(disk,live).size,2)
  assert.equal(batch.items[3].confirmation,undefined)
  const small=authorizeBatchItems(disk,new Set(serialPrefix(batch,1)),'smaller')
  assert.equal(authorizedQueueIds(small,new Set(['smaller',grant])).size,1)
  for(const status of ['unknown','failed','attention'] as const){
    const stored=structuredClone(disk)
    const item=stored.batches[0].items[1]
    item.status=status
    if(status==='failed'){item.failure='rejected';item.runningHubRejection={code:421,http:200}}
    const paused=holdSerialAfter(stored,item.id)
    assert.equal(authorizedQueueIds(paused,live).size,0)
    assert.equal(serialPrefix(paused.batches[0],2).length,0)
    assert.equal(resumeRows(rows,paused.shoots!.trial).filter(r=>r.selected).length,16)
  }
  const held=await make(1,4,2,3,0,true)
  assert.ok(held.items.every(i=>!i.confirmation))
  assert.equal(serialPrefix(held,3).length,3)
})

test('reject duplicate or incomplete exposure identities inside the atomic append', async()=>{
  const sample=await make(1,4,2)
  sample.items[1].exposure!.copy=1
  assert.throws(()=>queue(sample),/份次/)
  sample.items.pop()
  assert.throws(()=>queue(sample),/份数/)
})
