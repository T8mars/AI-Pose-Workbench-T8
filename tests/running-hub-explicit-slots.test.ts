import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleProxy } from '../functions/api/proxy'
import { RH_INFO, RH_RUN, RH_UPLOAD, RUNNINGHUB_APPS } from '../src/lib/runningHubEndpoints'
import { prepareRunningHubAngleEdit, type RunningHubAngleEditImages } from '../src/services/runningHub'
import fixture from './running-hub-live-slot-shape.json'

const key='fixture-only'
const png=new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:'image/png'})
for (const id of ['runninghub-cn','runninghub-global'] as const) {
  const contract=fixture[id]
  test(id+': missing left slot stops before uploads even if the live metadata has defaults but no required flag',async t=>{
    const calls:string[]=[]
    t.mock.method(globalThis,'fetch',async (url:string,init?:RequestInit)=>{
      assert.equal(url,'/api/proxy')
      const path=new URL(new Headers(init?.headers).get('x-target-url')!).pathname
      calls.push(path)
      if (path===RH_INFO) return Response.json({code:0,data:{nodeInfoList:contract.nodeInfoList}})
      assert.equal(path,RH_UPLOAD)
      return Response.json({code:0,data:{fileName:'openapi/fixture.png'}})
    })
    const sparse={base:png,front:png,right:png,mask:png} as RunningHubAngleEditImages
    const outcome=await prepareRunningHubAngleEdit({provider:id,apiKey:key,images:sparse,prompt:'synthetic test'}).then(
      x=>({sent:x.payload.nodeInfoList.map(n=>n.nodeId)}), e=>({blocked:String(e.message)}))
    console.log('SLOT_GUARD',id,JSON.stringify({calls,outcome}))
    assert.ok('blocked' in outcome && outcome.blocked.includes('left'))
    assert.deepEqual(calls,[])
  })
  test(id+': proxy stops omitted, blank and duplicate slots; accepts exactly five images and one prompt',async t=>{
    let upstream=0
    t.mock.method(globalThis,'fetch',async()=>{++upstream;return Response.json({code:0})})
    const input=contract.nodeInfoList.map(n=>({nodeId:n.nodeId,fieldName:n.fieldName,fieldValue:n.nodeId==='6'?'synthetic prompt':'openapi/input.png'}))
    const post=(nodeInfoList:unknown)=>handleProxy({request:new Request('http://localhost/api/proxy',{method:'POST',
      headers:{'x-target-url':RUNNINGHUB_APPS[id].origin+RH_RUN,authorization:'Bearer '+key},
      body:JSON.stringify({webappId:contract.appId,nodeInfoList}),
    })})
    const codes=[
      (await post(input.filter(n=>n.nodeId!=='3'))).status,
      (await post(input.map(n=>n.nodeId==='3'?{...n,fieldValue:'  '}:n))).status,
      (await post(input.map(n=>n.nodeId==='3'?input[1]:n))).status,
      (await post([...input].reverse())).status,
    ]
    console.log('PROXY_GUARD',id,JSON.stringify({codes,upstream}))
    assert.deepEqual(codes,[400,400,400,200])
    assert.equal(upstream,1)
  })
}
