import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleProxy } from '../functions/api/proxy'
import { RH_QUERY, RH_INFO, RH_RUN, RH_UPLOAD, RUNNINGHUB_APPS } from '../src/lib/runningHubEndpoints'
import * as service from '../src/services/runningHub'
import type { RunningHubTaskHandle, RunningHubAngleEditImages } from '../src/services/runningHub'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAgABACFXGcxAAAAAElFTkSuQmCC','base64')
const pic = (n:number) => new Blob([new Uint8Array([...png,n])], {type:'image/png'})
const base = pic(1), front = pic(2), left = pic(3), right = pic(4), mask = pic(5)
const hostImage = 'https://rh-images.xiaoyaoyou.com/images/output/edit.png'
const declared = [
  ...[4,2,1,3,5].map(nodeId => ({nodeId,fieldName:'image',fieldType:'IMAGE',fieldValue:'never-copy-a-default.png'})),
  {nodeId:6,fieldName:'value',fieldType:'STRING',required:true,fieldValue:'never-copy-a-default-prompt'},
]
const fakeId = '2130404109264834562'
const fakeKey = 'just-a-fixture-key'
const allowed = {
  'runninghub-cn': '2130384667051388929',
  'runninghub-global': '2130384926268043266',
} as const

for (const provider of ['runninghub-cn','runninghub-global'] as const) {
  test(provider+' proxy roundtrip: one explicit application submit, named inputs, and receipt-preserving resume',async t=>{
    const appId=allowed[provider]
    const origin=RUNNINGHUB_APPS[provider].origin
    const reversed = provider==='runninghub-global' ? declared.toReversed() : declared
    const outbound: string[]=[]
    let wire: unknown
    let submitted: RunningHubTaskHandle | undefined
    let preparing=0
    class Reader {
      onload?: () => void
      result=''
      async readAsDataURL(blob:Blob) {this.result='data:image/png;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload?.()}
    }
    const before=globalThis.FileReader
    Object.defineProperty(globalThis, 'FileReader', {configurable:true,value:Reader})
    t.after(()=>Object.defineProperty(globalThis, 'FileReader',{configurable:true,value:before}))
    t.mock.method(globalThis,'fetch',async(url:string,init?:RequestInit)=>{
      if (url==='/api/proxy') return handleProxy({request:new Request('http://localhost/api/proxy',init)})
      if(url===hostImage) {
        assert.equal(new Headers(init?.headers).has('authorization'),false)
        assert.equal(init?.credentials,'omit')
        return new Response(new Uint8Array(png),{headers:{'content-type':'image/png'}})
      }
      const dest=new URL(url)
      assert.equal(dest.origin,origin)
      assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+fakeKey)
      outbound.push(dest.pathname)
      if(dest.pathname===RH_INFO) {
        assert.equal(dest.searchParams.get('webappId'),appId);assert.equal(dest.searchParams.get('apiKey'),fakeKey)
        return Response.json({code:0,data:{nodeInfoList:reversed}})
      }
      if(dest.pathname===RH_UPLOAD) {
        const req=new Request(url,{method:'POST',headers:init?.headers,body:init?.body})
        const form=(await req.formData()).get('file')
        assert.ok(form instanceof Blob)
        const id=new Uint8Array(await form.arrayBuffer()).at(-1)
        return Response.json({code:0,data:{fileName:'openapi/ref-'+id+'.png'}})
      }
      const body=JSON.parse(String(init?.body))
      if (dest.pathname===RH_RUN) {
        assert.equal(preparing,1);wire=body
        return Response.json({code:0,data:{taskId:fakeId}})
      }
      assert.equal(dest.pathname,RH_QUERY)
      assert.deepEqual(body,{taskId:fakeId})
      assert.equal(submitted?.taskId,fakeId)
      assert.equal(submitted?.model,'Qwen Image 2.1 多角编辑')
      return Response.json({status:'SUCCESS',results:[{url:hostImage,outputType:'png'}]})
    })
    const images:RunningHubAngleEditImages = {right,base,mask,front,left}
    const args={provider,apiKey:fakeKey,images,prompt:'保持底图构图，仅调整布料颜色。'}
    assert.equal(typeof service.generateRunningHubAngleEdit,'function','new direct named-slot entry is not available')
    const result=await service.generateRunningHubAngleEdit({...args,onSubmitting:async()=>{++preparing},onSubmitted:async t=>{submitted=t}})
    const list=[1,2,3,4,5].map(id=>({nodeId:String(id),fieldName:'image',fieldValue:'openapi/ref-'+id+'.png'}))
    assert.deepEqual(wire,{apiKey:fakeKey,webappId:appId,nodeInfoList:[...list,{nodeId:'6',fieldName:'value',fieldValue:args.prompt}]})
    assert.deepEqual(outbound,[RH_INFO,...list.map(()=>RH_UPLOAD),RH_RUN,RH_QUERY])
    assert.equal(result.sourceImageUrl,hostImage);assert.equal(result.providerUsed,provider)
    assert.deepEqual(submitted && [submitted.baseUrl,submitted.provider,submitted.taskId], [origin,provider,fakeId])
    // Simulate reopen by consuming the receipt as serialized JSON. Query only.
    await service.resumeRunningHubTask({task:JSON.parse(JSON.stringify(submitted)),apiKey:fakeKey})
    assert.equal(outbound.filter(path=>path===RH_RUN).length,1)
    assert.equal(outbound.filter(path=>path===RH_QUERY).length,2)
    console.log('OBSERVED',provider,appId,'slots',list.map(n=>n.nodeId).join(','),'submit 1; query 2; receipt '+fakeId)
  })
}

test('reject unsupported metadata or malformed local inputs and invalid mask before any upload',async t=>{
  const args={provider:'runninghub-cn' as const,apiKey:fakeKey,prompt:'局部修色',images:{base,front,left,right,mask}}
  let upstream:unknown=declared
  let calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init?:RequestInit)=>{
    assert.equal(url,'/api/proxy')
    const target=new URL(new Headers(init?.headers).get('x-target-url')!)
    calls.push(target.pathname)
    assert.equal(target.pathname,RH_INFO)
    return Response.json({code:0,data:{nodeInfoList:upstream}})
  })
  if (typeof service.prepareRunningHubAngleEdit!=='function') assert.fail('named app preflight is not available')
  upstream=[...declared,{nodeId:7,fieldName:'unexpected',fieldType:'IMAGE'}]
  await assert.rejects(service.prepareRunningHubAngleEdit(args),/输入结构/)
  upstream=[...declared.slice(0,-1),{nodeId:6,fieldName:'text',fieldType:'STRING'}]
  await assert.rejects(service.prepareRunningHubAngleEdit(args),/输入结构/)
  upstream=[...declared.slice(0,-1),declared[0]]
  await assert.rejects(service.prepareRunningHubAngleEdit(args),/输入结构/)
  upstream=declared
  await assert.rejects(service.prepareRunningHubAngleEdit({...args,images:{...args.images,right:new Blob(['not an image'])}}),/有效的 PNG/)
  await assert.rejects(service.prepareRunningHubAngleEdit({...args,images:{...args.images,mask:new Blob([new Uint8Array([255,216,255,217])])}}),/遮罩须为 PNG/)
  assert.deepEqual(calls,Array(5).fill(RH_INFO))
  calls=[]
  await assert.rejects(service.prepareRunningHubAngleEdit({...args,images:{...args.images,extra:pic(9)} as RunningHubAngleEditImages}),/槽位/)
  await assert.rejects(service.prepareRunningHubAngleEdit({...args,apiKey:''}),/API Key/)
  assert.deepEqual(calls,[])
  console.log('OBSERVED invalid/missing-fields: metadata only, zero file uploads and zero submits')
})

test('new application ids are constrained by region and no alternate endpoint is granted',async t=>{
 const cn=RUNNINGHUB_APPS['runninghub-cn'].origin
 const overseas=allowed['runninghub-global']
 t.mock.method(globalThis,'fetch',()=>assert.fail('no upstream call expected'))
 const send=(path:string,method:string,body?:string)=>handleProxy({request:new Request('http://localhost/api/proxy',{method,body,headers:{'x-target-url':cn+path,authorization:'Bearer '+fakeKey}})})
 assert.equal((await send(RH_INFO+'?webappId='+overseas,'GET')).status,403)
 assert.equal((await send(RH_RUN,'POST',JSON.stringify({webappId:overseas,nodeInfoList:[{nodeId:1,fieldName:'image',fieldValue:'fixture'}]}))).status,400)
 assert.equal((await send('/task/openapi/workflow/run','POST','{}')).status,403)
 assert.equal((await send(RH_INFO+'?webappId='+allowed['runninghub-cn']+'&apiKey=placeholder','GET')).status,403)
 if(typeof service.prepareRunningHubAngleEdit==='function') {
  await assert.rejects(service.submitRunningHubGeneration({provider:'runninghub-cn', payload:{webappId:overseas,nodeInfoList:[]}},fakeKey),/应用与所选地区不匹配/)
 }
})

test('uncertain result is not resubmitted and an explicitly reused file is only uploaded once',async t=>{
 if(typeof service.generateRunningHubAngleEdit!=='function') assert.fail('named app submit is not available')
 let attempts=0, uploads=0, receipts=0
 t.mock.method(globalThis,'fetch',async(url:string,init?:RequestInit)=>{
  assert.equal(url,'/api/proxy')
  const target=new URL(new Headers(init?.headers).get('x-target-url')!)
  if(target.pathname===RH_INFO)return Response.json({code:0,data:{nodeInfoList:declared}})
  if(target.pathname===RH_UPLOAD) {++uploads;return Response.json({code:0,data:{fileName:'openapi/one.png'}})}
  assert.equal(target.pathname,RH_RUN);++attempts
  assert.equal(JSON.parse(String(init?.body)).webappId,allowed['runninghub-cn'])
  throw new TypeError('fixture connection dropped after send')
 })
 await assert.rejects(service.generateRunningHubAngleEdit({provider:'runninghub-cn',apiKey:fakeKey,images:{base,front:base,left:base,right:base,mask:base},prompt:'调色',onSubmitted:async()=>{++receipts}}),/提交结果未知/)
 assert.deepEqual([attempts,uploads,receipts],[1,1,0])
})
