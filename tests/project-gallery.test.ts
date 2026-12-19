import test from 'node:test'
import assert from 'node:assert/strict'
import { addProjectAsset,entryIsPrivate,freezeProjectAsset,jsonFootprint,newProject,projectSourceKey,readProjectIndex,removeProjectPick } from '../src/lib/projectGallery'
import { applyHistoryCleanup,previewHistoryCleanup,type CleanupInputs } from '../src/lib/projectStorage'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import { PROVIDER_META } from '../src/services/aiGenerator'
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

test('long public catalog IDs remain restorable without exempting arbitrary strings or credentials',async()=>{
  const raster=async()=>({url:data,width:8,height:8,bytes:32})
  const model='zhenzhen-image-gk-v2-edit'
  const snap=snapshot()
  snap.settings={...snap.settings,activeProvider:'seedance'}
  snap.models.seedance={model,customModel:''}
  const row=pick('sample',{provider:'seedance',model,snapshot:snap})
  const saved=await freezeProjectAsset(row,'asset-a',{},[],raster)
  assert.equal(saved.draft?.options.models.seedance?.model,model)
  assert.equal(saved.output.model,model)
  snap.models.seedance.customModel='token=example-secret'
  assert.equal((await freezeProjectAsset(row,'asset-b',{},[],raster)).draft,undefined)
  snap.models.seedance={model:model+'-unknown',customModel:''}
  assert.equal((await freezeProjectAsset(row,'asset-c',{},[],raster)).draft,undefined)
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

test('built-in PixAI, Doubao and Gemini choices retain restorable project drafts for the correct provider only', async()=>{
  const raster=async()=>({url:data,width:8,height:8,bytes:32})
  for(const provider of ['pixai','doubao','gemini'] as const){
    for(const {value:model} of PROVIDER_META[provider].models){
      if(model==='custom')continue
      const snap=snapshot()
      snap.settings={...snap.settings,activeProvider:provider}
      snap.models[provider]={model,customModel:''}
      const saved=await freezeProjectAsset(pick('source',{provider,model,snapshot:snap}),'art',{},[],raster)
      assert.equal(saved.output.model,model)
      assert.equal(saved.draft?.options.models[provider]?.model,model)
      assert.equal(saved.draft?.options.activeProvider,provider)
    }
  }
  const snap=snapshot()
  snap.settings={...snap.settings,activeProvider:'gpt'}
  const model=PROVIDER_META.pixai.models[0].value
  snap.models.gpt={model,customModel:''}
  const wrong=await freezeProjectAsset(pick('other',{provider:'gpt',model,snapshot:snap}),'art',{},[],raster)
  assert.equal(wrong.draft,undefined)
  assert.equal(wrong.output.model,'local-work-pack')
})

test('switching away from a workflow excludes its dormant nodes without dropping active supplementary references', async()=>{
  const idle='data:image/png;base64,SUQ='
  const snap=snapshot({portrait:null,costume:null,pose:null,workflowImagesIdentity:'inactive',
    workflowImages:{a:{id:'a',name:'旧节点',url:idle}},extraImages:[{id:'b',name:'背景',url:data}]})
  snap.settings={...snap.settings,activeProvider:'gpt'}
  const reads:string[]=[]
  const saved=await freezeProjectAsset(pick('active',{provider:'gpt',model:providers.gpt.model,snapshot:snap}),'art',{},[],async url=>{
    reads.push(url)
    return {url,width:8,height:8,bytes:32}
  })
  assert.ok(saved.draft)
  assert.equal(saved.draft.recipe.workflowImages,undefined)
  assert.equal(saved.draft.recipe.extraImages?.[0].url,data)
  assert.deepEqual(saved.output.importedWork?.refs.map(ref=>ref.slot),['extra'])
  assert.ok(!reads.includes(idle))
})

test('project and pick labels count Unicode code points and normalize full-width text before comparing',async()=>{
  const original='🌿'.repeat(40)
  const first=newProject(readProjectIndex(undefined),original,'first',date,[])
  assert.equal(first.projects[0].name,original)
  assert.throws(()=>newProject(first,original+'尾','second',date,[]),/40/)
  const next=newProject(first,'ＡＢＣ','second',date,[])
  assert.throws(()=>newProject(next,' abc ','third',date,[]),/同名/)
  const title='夏'.repeat(79)+'🌿'
  const saved=await freezeProjectAsset(pick('source',{recipeSummary:title+'尾'}),'art',{},[],async()=>({url:data,width:8,height:8,bytes:32}))
  assert.equal(saved.entry.title,title)
  assert.equal(saved.output.recipeSummary,title)
})
