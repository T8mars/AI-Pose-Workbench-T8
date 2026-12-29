import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkReferenceSlots, generateWithRunningHub, generateRunningHubAngleEdit, generateRunningHubMaskedEdit, resumeRunningHubTask,
  RunningHubReceiptConflict, RunningHubRejectedError, submitRunningHubGeneration, type RunningHubTaskHandle } from '../src/services/runningHub'
import { RH_INFO, RH_RUN, RH_QUERY, RH_UPLOAD, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME,
  RUNNINGHUB_ANGLE_MODEL_NAME, RUNNINGHUB_MASK_MODEL_NAME } from '../src/lib/runningHubEndpoints'
import { stageLimitedGroup, nextBatchJob, isRunningHubCapacityHold, type SeedanceBatch, type SeedanceQueue, type BatchItem } from '../src/lib/seedanceBatch'
import { parseAngleReceipt } from '../src/lib/runningHubAngleReceipt'
import fixture from './running-hub-live-slot-shape.json'

const key = 'fixture-test-not-a-key'
const png = () => new Blob([new Uint8Array([137,80,78,71,13,10,26,10,0,1])],{type:'image/png'})
const taskId = '2103915003115216898'
const text = {nodeId:'11',fieldName:'prompt',fieldType:'STRING'}
const image = (i:number, required=false) => ({nodeId:String(i),fieldName:'image'+i,fieldType:'IMAGE',required})
const inputs = [text,image(4),image(2,true),image(1,true),image(3,true)]
const baseRecipe = {portrait:null,costume:null,pose:null,extraImages:[{id:'pic',name:'ref',url:'data:image/png;base64,iVBORw0KGgo='}]}

for (const provider of ['runninghub-cn','runninghub-global'] as const) {
  const app = RUNNINGHUB_APPS[provider]
  test(provider+' live layout guard: exact slots, one read per click, no upload or submission',async t=>{
    let fields: unknown = inputs
    let http = 200
    const urls:string[] = []
    t.mock.method(globalThis,'fetch',async (_:string, init:RequestInit)=>{
      const target = new URL(new Headers(init.headers).get('x-target-url')!)
      urls.push(target.href)
      assert.equal(init.method,'GET')
      assert.equal(target.origin,app.origin)
      assert.equal(target.pathname,RH_INFO)
      assert.equal(init.body,undefined)
      return Response.json({code:0,data:{nodeInfoList:fields}},{status:http})
    })
    const check = (n:number[],angle=false)=>checkReferenceSlots(provider,key,n,angle)
    assert.equal((await checkReferenceSlots(provider,'',[3],false)).kind,'missing-key')
    assert.deepEqual(await check([0]),{kind:'missing',row:0,slot:1})
    assert.equal(urls.length,0)
    assert.deepEqual(await check([3,4,3]),{kind:'ready',max:4})
    assert.equal(urls.length,1)
    assert.equal(new URL(urls[0]).searchParams.get('webappId'),app.appId)
    assert.deepEqual(await check([3,2,4]),{kind:'missing',row:1,slot:3})
    assert.deepEqual(await check([4,3,5]),{kind:'excess',row:2,slot:5})
    fields = [text,image(1),image(2),image(2)]
    assert.deepEqual(await check([3]),{kind:'layout',row:0,slot:3})
    fields = [text,image(1),{...image(2),nodeName:'参考图3'}]
    assert.equal((await check([2])).kind,'layout')
    fields = fixture[provider].nodeInfoList
    assert.deepEqual(await check([5],true),{kind:'ready',max:5})
    assert.equal(new URL(urls.at(-1)!).searchParams.get('webappId'),app.angleAppId)
    assert.deepEqual(await check([4],true),{kind:'missing',row:0,slot:5})
    fields = fixture[provider].nodeInfoList.filter(f=>String(f.nodeId)!=='3')
    assert.deepEqual(await check([5],true),{kind:'layout',row:0,slot:3})
    http = 401
    assert.equal((await check([3])).kind,'denied')
    http = 502
    assert.equal((await check([3])).kind,'unavailable')
    assert.equal(urls.length,10)
  })
  for (const mode of ['standard','angle','mask'] as const) {
    test(provider+' '+mode+': conflicting receipt keeps original region, ID and mode; no retry or implicit query',async t=>{
      const calls:string[]=[]
      const saved:RunningHubTaskHandle[]=[]
      const appId=mode==='standard'?app.appId:app.angleAppId
      t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
        if (url.startsWith('data:')) return new Response(png())
        const target = new URL(new Headers(init.headers).get('x-target-url')!)
        assert.equal(target.origin,app.origin)
        calls.push(target.pathname)
        switch (target.pathname) {
          case RH_INFO: return Response.json({code:0,data:{nodeInfoList:mode==='standard'?[text,image(1)]:fixture[provider].nodeInfoList}})
          case RH_UPLOAD: return Response.json({code:0,data:{fileName:'openapi/synthetic.png'}})
          case RH_RUN:
            assert.equal(JSON.parse(String(init.body)).webappId,appId)
            return Response.json({code:'421',msg:'private-response',data:{taskId}},{status:mode==='angle'?400:200})
          case RH_QUERY:
            assert.deepEqual(JSON.parse(String(init.body)),{taskId})
            return Response.json({status:'UNKNOWN'})
          default: assert.fail('unexpected request')
        }
      })
      const args={provider,apiKey:key,prompt:'fixture',onSubmitted:async(task:RunningHubTaskHandle)=>{saved.push(task)}}
      const result = mode==='angle'?generateRunningHubAngleEdit({...args,images:{base:png(),front:png(),left:png(),right:png(),mask:png()}})
        :mode==='mask'?generateRunningHubMaskedEdit({...args,base:png(),mask:png()})
        :generateWithRunningHub({...args,recipe:baseRecipe})
      await assert.rejects(result,(e:unknown)=>e instanceof RunningHubReceiptConflict && !(e instanceof RunningHubRejectedError))
      assert.equal(saved.length,1)
      const receipt = JSON.parse(JSON.stringify(saved[0]))
      assert.deepEqual(receipt,{provider,baseUrl:app.origin,taskId,needsReview:true,submittedAt:receipt.submittedAt,
        model:mode==='standard'?RUNNINGHUB_MODEL_NAME:mode==='angle'?RUNNINGHUB_ANGLE_MODEL_NAME:RUNNINGHUB_MASK_MODEL_NAME})
      assert.equal(calls.filter(c=>c===RH_RUN).length,1)
      assert.equal(calls.includes(RH_QUERY),false)
      const before = calls.length
      await assert.rejects(resumeRunningHubTask({task:receipt,apiKey:key}),/暂未确认/)
      assert.deepEqual(calls.slice(before),[RH_QUERY])
    })
  }
  test(provider+' unknown/mismatched receipts never downgrade to a retryable rejection',async t=>{
    let data:unknown
    const prepared={provider,payload:{webappId:app.appId,nodeInfoList:[]}}
    t.mock.method(globalThis,'fetch',async()=>Response.json(data))
    for (const id of ['malformed',Number(taskId),{value:'1'}]) {
      data={code:421,data:{taskId:id}}
      await assert.rejects(submitRunningHubGeneration(prepared,key),e=>e instanceof Error && !(e instanceof RunningHubRejectedError))
    }
    data={code:421,taskId:'33',data:{taskId}}
    await assert.rejects(submitRunningHubGeneration(prepared,key),/结果未知/)
    data={code:421,taskId}
    await assert.rejects(submitRunningHubGeneration(prepared,key),RunningHubReceiptConflict)
    data={code:421,data:{taskId:''}}
    await assert.rejects(submitRunningHubGeneration(prepared,key),RunningHubRejectedError)
    const pending={provider,at:11,taskId,state:'pending',needsReview:true}
    assert.deepEqual(parseAngleReceipt(JSON.stringify({...pending,key})),pending)
  })
}

test('stage only the reviewed 421 refusals, never grant permission, reject stale or mixed batches',()=>{
  const reject:BatchItem = {id:'a',status:'failed',failure:'rejected',attemptGroup:'old',runningHubRejection:{http:200,code:421}}
  const tasks:BatchItem[]=[
    reject,{...reject,id:'b'},{...reject,id:'known',task:{taskId} as RunningHubTaskHandle},
    {...reject,id:'u',status:'unknown'},{...reject,id:'later',status:'attention'},
    {...reject,id:'discard',abandoned:true},{...reject,id:'private'},
    {...reject,id:'other',runningHubRejection:{http:200,code:416}},
  ]
  assert.deepEqual(tasks.filter(isRunningHubCapacityHold).map(t=>t.id),['a','b','private'])
  const batch = {id:'one',snapshot:{settings:{activeProvider:'runninghub-global'}},items:tasks} as SeedanceBatch
  const nextBatch = {...batch,id:'two',items:[{...reject,id:'old'}]}
  const stored:SeedanceQueue = {batches:[batch,nextBatch],paused:false,submissionPaused:false}
  const next = stageLimitedGroup(stored,stored,'one',['a','b'])
  assert.equal(next.batches[1],nextBatch)
  assert.deepEqual(next.batches[0].items.slice(2),tasks.slice(2))
  for (const item of next.batches[0].items.slice(0,2)) {
    assert.equal(item.status,'queued')
    assert.equal(item.task ?? item.confirmation ?? item.runningHubRejection,undefined)
  }
  assert.ok(!nextBatchJob(next.batches[0].items,new Set(),new Set(),new Set(),new Set()))
  for(const invalid of ['known','u','later','discard','other','old']) assert.throws(()=>stageLimitedGroup(stored,stored,'one',['a',invalid]))
  assert.throws(()=>stageLimitedGroup(next,stored,'one',['a','b']))
  const changed=structuredClone(stored)
  changed.batches[0].items[0].attemptGroup='different'
  assert.throws(()=>stageLimitedGroup(changed,stored,'one',['a','b']))
})
