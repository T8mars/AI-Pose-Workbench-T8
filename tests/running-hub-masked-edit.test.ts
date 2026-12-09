import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editBranchIssue, makeMaskedEditBranch } from '../src/lib/editBranch'
import { isRunningHubOutput, RUNNINGHUB_APPS, RH_INFO, RH_UPLOAD, RH_RUN, RH_QUERY } from '../src/lib/runningHubEndpoints'
import { generateRunningHubMaskedEdit } from '../src/services/runningHub'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { GenerationHistoryItem } from '../src/types/gallery'

const bytes = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAgABACFXGcxAAAAAElFTkSuQmCC','base64'))
const pic = 'data:image/png;base64,' + Buffer.from(bytes).toString('base64')
const base = new Blob([bytes],{type:'image/png'})
const mask = new Blob([bytes, new Uint8Array([0])],{type:'image/png'})
const parent: GenerationHistoryItem = {id:'original',createdAt:1,imageUrl:pic,model:'old',provider:'runninghub-cn',prompt:'',recipeSummary:'fixture'}
const input = {maskPng:pic,width:96,height:96,cloudProvider:'runninghub-global' as const}
const contract = [
  ...[1,2,3,4,5].map(nodeId=>({nodeId:String(nodeId), fieldName:'image',fieldType:'IMAGE'})),
  {nodeId:'6',fieldName:'value',fieldType:'STRING'},
]
const key = 'not-a-live-key'
const cdn = 'https://rh-comfyui01.tos-cn-beijing.volces.com/vendor/output/render.png'
const provider = 'runninghub-global' as const
function config() {
  const c = structuredClone(DEFAULT_API_CONFIG)
  c.providers[provider].apiKey=key
  c.activeProvider=provider
  return c
}

test('cloud mask drafts are explicit by region; private results and old drafts do not migrate silently', () => {
  const cfg = config()
  const draft=makeMaskedEditBranch(parent,cfg,input,true,'reference','Retouch the seam.')
  assert.equal(draft.options.activeProvider,provider)
  assert.equal(draft.recipe.editBranch?.target,'mask')
  assert.equal(editBranchIssue(draft.recipe,cfg,'Retouch the seam.'),undefined)
  assert.match(editBranchIssue(draft.recipe,{...cfg,activeProvider:'runninghub-cn'},'Retouch the seam.') || '',/地区/)
  const old = {...draft.recipe,editBranch:{...draft.recipe.editBranch!,target:'mask' as const,cloudProvider:undefined,
    localBase:'http://127.0.0.1:8188',checkpoint:'untouched.safetensors',seed:1,denoise:0.5,maskPng:pic,width:96,height:96}}
  assert.match(editBranchIssue(old,cfg,'Retouch the seam.') || '',/旧蒙版/)
  assert.throws(()=>makeMaskedEditBranch({...parent,privateLocal:true},cfg,input,false,'reference'),/私密/)
})
test('exact vendor CDN output gate does not admit sibling hosts, credentials or other paths',()=>{
 assert.equal(isRunningHubOutput(new URL(cdn)),true)
 assert.equal(isRunningHubOutput(new URL('https://rh-hk-images-1252422369.cos.ap-hongkong.myqcloud.com/vendor/output/render.png')),true)
 assert.equal(isRunningHubOutput(new URL('https://rh-hk-images-1252422369.cos.ap-hongkong.myqcloud.com/vendor/input/render.png')),false)
 for(const target of [
   cdn.replace('rh-comfyui01','other'),
   cdn.replace('/output/','/input/'),
   cdn.replace('https://','https://user:pass@'),
 ]) assert.equal(isRunningHubOutput(new URL(target)),false)
})
test('app contract is checked before uploads, and a just-changed privacy label adds no submission', async t => {
 const origin = RUNNINGHUB_APPS[provider].origin
 const paths:string[]=[]
 let metadata = contract
 t.mock.method(globalThis,'fetch', async (url:string, init?:RequestInit)=>{
   assert.equal(url,'/api/proxy')
   const parsed = new URL(new Headers(init?.headers).get('x-target-url')!)
   assert.equal(parsed.origin,origin)
   paths.push(parsed.pathname)
   if(parsed.pathname===RH_INFO) return Response.json({code:0,data:{nodeInfoList:metadata}})
   assert.equal(parsed.pathname,RH_UPLOAD)
   return Response.json({code:0,data:{fileName:'openapi/base.png'}})
 })
 const params = {provider, apiKey:key, base,mask,prompt:'Remove a seam defect.'}
 await assert.rejects(generateRunningHubMaskedEdit({...params,apiKey:''}),/API Key/)
 assert.deepEqual(paths,[])
 metadata=contract.slice(1)
 await assert.rejects(generateRunningHubMaskedEdit(params),/输入结构/)
 assert.deepEqual(paths,[RH_INFO])
 metadata=contract
 let checks=0
 await assert.rejects(generateRunningHubMaskedEdit({...params,beforeUpload:async()=>{if(++checks===2) throw new Error('privacy changed')}}),/privacy changed/)
 assert.deepEqual(paths,[RH_INFO,RH_INFO,RH_UPLOAD])
 assert.equal(paths.includes(RH_RUN)||paths.includes(RH_QUERY),false)
})


test('a persisted guide marker without its session file never falls back to unguided upload', async t => {
  const { generateCharacterImage } = await import('../src/services/aiGenerator')
  const cfg=config()
  const draft=makeMaskedEditBranch(parent,cfg,input,true,'reference','Retouch the seam.',true)
  assert.equal(draft.recipe.editBranch?.target==='mask' && draft.recipe.editBranch.guideRequired,true)
  assert.deepEqual(Object.keys(draft.recipe.editBranch!).filter(k=>/guide/i.test(k)),['guideRequired'])
  t.mock.method(globalThis,'fetch',()=>assert.fail('a missing session guide must not trigger any fetch'))
  await assert.rejects(generateCharacterImage({recipe:draft.recipe,prompt:'Retouch the seam.',config:cfg}),/引导图未随草稿保存/)
})

test('guided masked edit calls the fixed app, uploads each image once and binds the guide only to slot 3',async t=>{
 const paths:string[]=[];const guide = new Blob([bytes,new Uint8Array([7])],{type:'image/png'})
 const wire:string[]=[]
 t.mock.method(globalThis,'fetch',async (url:string,init?:RequestInit)=>{
   if(url===cdn) return new Response(bytes.slice(),{headers:{'content-type':'image/png'}})
   assert.equal(url,'/api/proxy')
   const path=new URL(new Headers(init?.headers).get('x-target-url')!).pathname
   paths.push(path)
   if(path===RH_INFO)return Response.json({code:0,data:{nodeInfoList:contract}})
   if(path===RH_UPLOAD){
     const file=(init?.body as FormData).get('file') as Blob
     const marker = new Uint8Array(await file.arrayBuffer()).at(-1)
     return Response.json({code:0,data:{fileName:'openapi/ref-'+marker+'.png'}})
   }
   if(path===RH_RUN){
     const body=JSON.parse(String(init?.body))
     assert.equal(body.webappId,RUNNINGHUB_APPS[provider].angleAppId)
     wire.push(...body.nodeInfoList.map((n:{fieldValue:string})=>n.fieldValue))
     return Response.json({code:0,data:{taskId:'2130425122618834946'}})
   }
   assert.equal(path,RH_QUERY)
   return Response.json({status:'SUCCESS',results:[{url:cdn,outputType:'png'}]})
 })
 class Reader {
   result=''
   onload?:()=>void
   async readAsDataURL(blob:Blob){this.result='data:image/png;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload?.()}
 }
 const before=globalThis.FileReader
 Object.defineProperty(globalThis,'FileReader',{configurable:true,value:Reader})
 t.after(()=>Object.defineProperty(globalThis,'FileReader',{configurable:true,value:before}))
 await generateRunningHubMaskedEdit({provider,apiKey:key,base,mask,guide,prompt:'Restore fingertips.'})
 assert.deepEqual(paths,[RH_INFO,RH_UPLOAD,RH_UPLOAD,RH_UPLOAD,RH_RUN,RH_QUERY])
 const baseURL='openapi/ref-'+bytes.at(-1)+'.png'
 assert.deepEqual(wire.slice(0,5),[baseURL,baseURL,'openapi/ref-7.png',baseURL,'openapi/ref-0.png'])
 assert.match(wire[5],/Image 3 is an optional local placement and shape guide/)
})

