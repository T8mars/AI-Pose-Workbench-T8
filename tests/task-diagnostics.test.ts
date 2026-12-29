import assert from 'node:assert/strict'
import test from 'node:test'
import { taskStamp, taskTimeline, taskRecovery, shareTaskDiagnostic, batchDiagnosticState, TASK_MILESTONE_LABEL, TASK_STATE_LABEL } from '../src/lib/taskDiagnostics'
import { projectTaskDiagnostics } from '../src/lib/pendingTasks'
import { appendBatch, restoreBatch, type BatchItem, type SeedanceBatch } from '../src/lib/seedanceBatch'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import en from '../src/i18n/locales/en'
import th from '../src/i18n/locales/th'
import type { GenerationSnapshot } from '../src/types/gallery'

const epoch=1780000000000
const task={provider:'runninghub-cn' as const,baseUrl:'https://www.runninghub.cn' as const,
  taskId:'190313353433435323',model:'model-path-forbidden',submittedAt:epoch}
const {providers,...settings}=structuredClone(DEFAULT_API_CONFIG)
settings.activeProvider='runninghub-cn'
const snapshot:GenerationSnapshot={settings,models:Object.fromEntries(Object.entries(providers).map(([id,c])=>[id,{model:c.model,customModel:c.customModel}])) as GenerationSnapshot['models'],
  prompt:'do not share this fixture prompt',recipe:{portrait:null,costume:null,pose:null}}
const cap:BatchItem={id:'c',status:'failed',failure:'rejected',runningHubRejection:{http:200,code:421},milestones:{prepare:epoch,submit:epoch+10}}

test('whitelisted receipt never contains identifiers, endpoint, prompt, path, image or credentials',()=>{
  const row={provider:'runninghub-cn' as const,state:'capacity' as const,hasReceipt:false,
    stages:{prepare:epoch,submit:epoch+2,query:Number.NaN,save:800},
    rejection:{http:200,code:421,password:'raw-secret'},
    task, prompt:snapshot.prompt, sourceImageUrl:'https://example.invalid/input', image:'data:image/png;base64,abc',
    path:'E:/private-fixture/test',model:'path-with-local-username',apiKey:'key-in-object', amount:42}
  const safe=shareTaskDiagnostic(row,false)
  assert.deepEqual(JSON.parse(safe),{schema:'t8-task-diagnostic-v1',channel:'runninghub-cn',state:'capacity',receipt:'not-recorded',
    response:{http:200,code:421},milestones:[{event:'prepare',at:new Date(epoch).toISOString()},{event:'submit',at:new Date(epoch+2).toISOString()}]})
  assert.doesNotMatch(safe,/19031335|private-fixture|example\.invalid|do not share|apiKey|key-in-object|path-with|base64|password|amount/i)
  const locked=JSON.parse(shareTaskDiagnostic(row,true))
  assert.equal(locked.channel,undefined);assert.equal(locked.milestones,undefined)
  const invalid=JSON.parse(shareTaskDiagnostic({...row,rejection:{http:721,code:421}},false))
  assert.equal(invalid.response,undefined)
})

test('actions may hold, reconcile, lookup or save local bytes, never submit',()=>{
  assert.equal(batchDiagnosticState(cap,false,false),'capacity')
  assert.equal(taskRecovery({state:'capacity',hasReceipt:false}),'hold')
  assert.equal(taskRecovery({state:'unknown',hasReceipt:false}),'reconcile')
  assert.equal(taskRecovery({state:'remote',hasReceipt:true}),undefined)
  assert.equal(taskRecovery({state:'save',hasReceipt:true},false),'lookup')
  assert.equal(taskRecovery({state:'save',hasReceipt:true},true),'save-only')
  assert.equal(taskRecovery({state:'save',hasReceipt:false},true),undefined)
  assert.equal(batchDiagnosticState({id:'missing-handle',status:'attention'},false,false),'unknown')
  assert.equal(batchDiagnosticState({id:'failed-unknown',status:'failed',error:'server HTML'},false,false),'unclear')
})

test('task milestones keep original evidence and do not invent a receipt after browser restart',()=>{
  const base=taskStamp(undefined,epoch,'prepare')
  const later=taskStamp(base,epoch+1,'submit','prepare')
  assert.deepEqual(taskTimeline(later),[{event:'prepare',time:epoch},{event:'submit',time:epoch+1}])
  const batch:SeedanceBatch={id:'batch',snapshot,summary:'local summary',createdAt:epoch,paused:false,items:[
    cap,{id:'a',status:'submitting',milestones:later},{id:'b',status:'attention',failure:'save',task,milestones:{receipt:epoch+1,query:epoch+2,result:epoch+3}},
  ]}
  const restored=restoreBatch(batch)!
  const p=projectTaskDiagnostics([restored],false,null,false,{b:'data:image/png;base64,eA=='})
  assert.deepEqual(p.attention.map(x=>[x.key,x.diagnostic.state,x.diagnostic.hasReceipt]),[['b','save',true],['a','unknown',false],['c','capacity',false]])
  assert.equal(p.recent.length+p.pending.length,0)
  assert.equal(p.attention[1].diagnostic.stages?.receipt,undefined)
  assert.equal(p.attention[0].diagnostic.stages?.save,undefined)
})

test('actionable tasks survive both independent batch retention and the recent result cap',()=>{
  const batch:SeedanceBatch={id:'cap',snapshot,summary:'test',createdAt:epoch,paused:false,items:[cap]}
  let queue={batches:[batch],paused:false}
  for(let i=1;i<=28;i++){
    queue=appendBatch(queue,{...batch,id:'done'+i,createdAt:epoch+i,items:[{id:'d'+i,status:'done'}]},true)
  }
  const {attention,pending,recent}=projectTaskDiagnostics(queue.batches,false,null,false,{})
  assert.deepEqual(attention.map(row=>row.key),['c'])
  assert.equal(pending.length,0)
  assert.equal(recent.length,20)
  assert.equal(recent[0].key,'d28')
  const conflict=restoreBatch({...batch,items:[{...cap,task}]})!
  const [row]=projectTaskDiagnostics([conflict],false,null,false,{}).attention
  assert.equal(taskRecovery(row.diagnostic),'lookup')
  assert.equal(row.taskId,task.taskId)
  assert.equal(projectTaskDiagnostics([{...batch,items:[{...cap,skipped:true}]}],false,null,false,{}).attention.length,0)
})

test('all dynamic task labels are localized',()=>{
  for(const label of [...Object.values(TASK_MILESTONE_LABEL),...Object.values(TASK_STATE_LABEL)]) {
    assert.ok((en as Record<string,string>)[label],label)
    assert.ok((th as Record<string,string>)[label],label)
  }
})
