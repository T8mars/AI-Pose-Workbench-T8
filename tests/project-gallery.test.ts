import test from 'node:test'
import assert from 'node:assert/strict'
import { addProjectAsset,entryIsPrivate,freezeProjectAsset,jsonFootprint,newProject,projectSourceKey,readProjectIndex,removeProjectPick } from '../src/lib/projectGallery'
import { applyHistoryCleanup,previewHistoryCleanup,type CleanupInputs } from '../src/lib/projectStorage'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import { RUNNINGHUB_APPS } from '../src/lib/runningHubEndpoints'
import type { GenerationHistoryItem,GenerationSnapshot,RecipeState } from '../src/types/gallery'

const date=1780000000000
const data='data:image/png;base64,iVBORw0KGgoBAAA='
const config=structuredClone(DEFAULT_API_CONFIG)
const {providers,...settings}=config
settings.activeProvider='runninghub-cn'
const pick=(id:string,fields:Partial<GenerationHistoryItem>={}):GenerationHistoryItem=>({
  id,createdAt:date,provider:'runninghub-cn',model:'Qwen Edit',imageUrl:data,prompt:'same light',recipeSummary:id,
  ...fields,
})
const snapshot=(recipe:RecipeState={portrait:null,costume:null,pose:null}):GenerationSnapshot=>({recipe,prompt:'same light',settings,
  models:{...providers,'runninghub-cn':{model:RUNNINGHUB_APPS['runninghub-cn'].appId,customModel:''}}})

test('archive keeps a safe RunningHub recipe without the pasted endpoint, private id or credentials',async()=>{
  const src=pick('runninghub-cn:https://private.invalid/?token=secret:id',{snapshot:snapshot(),
    sourceImageUrl:'https://private.invalid/output?id=secret'})
  src.snapshot!.settings={...src.snapshot!.settings,comfyuiParams:{...src.snapshot!.settings.comfyuiParams,workflowJson:'raw-secret-body'}}
  src.snapshot!.models['runninghub-cn']={...src.snapshot!.models['runninghub-cn'],apiKey:'credential-must-not-copy'} as typeof providers['runninghub-cn']
  // Supply ordinary decoded raster contract, not a network fetch in unit tests.
  const raster=async()=>({url:data,width:8,height:8,bytes:32})
  const pinned=await freezeProjectAsset(src,'asset-1',{},['credential-must-not-copy'],raster)
  assert.ok(pinned.draft)
  assert.equal(pinned.draft.options.activeProvider,'runninghub-cn')
  assert.equal(pinned.draft.options.models['runninghub-cn']?.model,RUNNINGHUB_APPS['runninghub-cn'].appId)
  assert.equal(pinned.entry.source,projectSourceKey(src.id))
  assert.doesNotMatch(JSON.stringify(pinned),/private\.invalid|credential-must-not-copy|raw-secret-body|apiKey|sourceImageUrl/)
  assert.equal(entryIsPrivate(pinned.entry,{['result:'+src.id]:true}),true)
})

test('one frozen asset is shared by two projects; dropping one reference never deletes the other',async()=>{
  const a=newProject(readProjectIndex(undefined),'甲项目','p1',date,[])
  const b=newProject(a,'乙项目','p2',date,[])
  const raster=async()=>({url:data,width:8,height:8,bytes:32})
  const item=await freezeProjectAsset(pick('one'),'art1',{},[],raster)
  const first=addProjectAsset(b,'p1',item.entry,date)
  const repeated=addProjectAsset(first.index,'p2',{...item.entry,id:'possible-new'},date+1)
  assert.equal(repeated.write,false)
  assert.equal(repeated.index.assets.length,1)
  const removed=removeProjectPick(repeated.index,'p1','art1')
  assert.equal(removed.deleteAsset,false)
  assert.equal(removed.index.projects[1].picks[0].assetId,'art1')
  assert.equal(removeProjectPick(removed.index,'p2','art1').deleteAsset,true)
  assert.throws(()=>newProject(a,'name with bearer test','invalid',date,[]),/凭据/)
})

test('cleanup does not select pinned, retained, branch/source, active-task or private history; exact selected ids only',async()=>{
  const i=newProject(readProjectIndex(undefined),'测试项目','p1',date,[])
  const archived=await freezeProjectAsset(pick('pinned'),'art1',{},[],async()=>({url:data,width:8,height:8,bytes:32}))
  const index=addProjectAsset(i,'p1',archived.entry,date).index
  const sourceBranch=(id:string)=>({parentId:id,referenceId:'r',restricted:false,target:'extra' as const})
  const rows=[pick('pinned'),pick('retained',{retained:true}),pick('source'),pick('child',{snapshot:snapshot({
    portrait:null,costume:null,pose:null,editBranch:sourceBranch('source')})}),pick('active-src'),pick('private'),pick('temp-a'),pick('temp-b')]
  const input:CleanupInputs={history:rows,index,named:[],marks:{'result:private':true},job:{prompt:'',summary:'',
    snapshot:snapshot({portrait:null,costume:null,pose:null,editBranch:sourceBranch('active-src')})}}
  const preview=previewHistoryCleanup(input,true)
  assert.equal(preview.protectedCount,6)
  assert.deepEqual(preview.rows.map(x=>x.id),['temp-a','temp-b'])
  assert.deepEqual(applyHistoryCleanup(input,preview,['temp-a'],true).map(x=>x.id),rows.map(x=>x.id).filter(x=>x!=='temp-a'))
  assert.throws(()=>applyHistoryCleanup(input,preview,['retained'],true),/可清理/)
  assert.throws(()=>applyHistoryCleanup({...input,history:[...rows,pick('latest')]},preview,['temp-a'],true),/重新预览/)
  assert.throws(()=>applyHistoryCleanup({...input,history:rows.map(x=>x.id==='temp-a'?{...x,imageUrl:data+'A'}:x)},
    preview,['temp-a'],true),/重新预览/)
  assert.throws(()=>applyHistoryCleanup({...input,draft:{portrait:null,costume:null,pose:null,editBranch:sourceBranch('temp-a')}},
    preview,['temp-a'],true),/重新预览/)
})

test('estimated JSON footprint counts Unicode, base64 payload and escaping',()=>{
  const row={a:'快😀\n"\\',image:data,arr:[12,undefined,true],absent:undefined}
  assert.equal(jsonFootprint(row),new TextEncoder().encode(JSON.stringify(row)).byteLength)
})
