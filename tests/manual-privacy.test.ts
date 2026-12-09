import assert from 'node:assert/strict'
import test from 'node:test'
import { assetIsPrivate, changedPrivacy, effectiveOutputPrivacy, isMarked, jobIsPrivate, outputIsPrivate, privateLocalIssue, recipeIsPrivate, safeModeOnStart } from '../src/lib/manualPrivacy'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { GenerationHistoryItem, RecipeState } from '../src/types/gallery'
const recipe:RecipeState={portrait:null,costume:null,pose:null,extraImages:[{id:'fixture-original',name:'reference',url:'data:image/png;base64,YQ=='}]}
const result={id:'result-b',model:'image',provider:'comfyui',createdAt:1,prompt:'untouched',imageUrl:'data:image/png;base64,YQ==',recipeSummary:'sample'} satisfies GenerationHistoryItem
test('manual privacy follows the referenced ID into the draft and queued job and does not label unknown data safe',()=>{
  const first=changedPrivacy({},'asset','fixture-original',true)
  assert.equal(isMarked(first,'asset','fixture-original'),true)
  assert.equal(assetIsPrivate({id:'new',source:'fan'},{}),false) // fan distribution is a separate rule
  assert.equal(assetIsPrivate({id:'unmarked'},first),false)
  assert.equal(recipeIsPrivate(recipe,first),true)
  assert.equal(jobIsPrivate('awaiting',recipe,first),true)
  assert.equal(outputIsPrivate(result,first),false)
  const later=changedPrivacy(first,'result',result.id,true)
  assert.equal(effectiveOutputPrivacy(result,later).privateLocal,true)
  assert.notEqual(effectiveOutputPrivacy(result,later),result)
  assert.equal(outputIsPrivate(result,changedPrivacy(later,'result',result.id,false)),false)
})
test('default startup closes prior unlocked sessions but current session and explicit legacy opt-out work',()=>{
  assert.equal(safeModeOnStart({startup:null,session:null,legacy:'false'}),true)
  assert.equal(safeModeOnStart({startup:'true',session:'unlocked',legacy:'true'}),false)
  assert.equal(safeModeOnStart({startup:'false',session:null,legacy:'false'}),false)
})
test('private drafts can edit via pinned loopback only, rejecting locked, remote, unpinned and web references',()=>{
  const base=structuredClone(DEFAULT_API_CONFIG)
  assert.match(privateLocalIssue(base,recipe,'http://127.0.0.1:4273',false) || '',/只可发往/)
  base.activeProvider='comfyui'
  base.comfyuiParams.stitchedNodeId='none'
  base.providers.comfyui.baseUrl='/comfy'
  assert.match(privateLocalIssue(base,recipe,'http://127.0.0.1:4273',false) || '',/只可发往/)
  base.providers.comfyui.baseUrl='/comfy/port/8188'
  assert.equal(privateLocalIssue(base,recipe,'http://127.0.0.1:4273',false),undefined)
  assert.match(privateLocalIssue(base,recipe,'http://127.0.0.1:4273',true) || '',/解锁/)
  assert.match(privateLocalIssue(base,{...recipe,extraImages:[{id:'r',name:'r',url:'https://example.invalid/a.png'}]},'http://127.0.0.1:4273',false) || '',/本机的图片/)
})

test('portable archive rejects private results or selections before a single image read',async()=>{
  const {exportWorkPack}=await import('../src/lib/workPack')
  const {buildBatchArchive,batchArchiveSelection}=await import('../src/lib/batchArchive')
  const {buildPersonalZip}=await import('../src/lib/personalArchive')
  const marks=changedPrivacy({},'result',result.id,true)
  assert.deepEqual(batchArchiveSelection([result],false,marks),[])
  let reads=0
  const read=async()=>{reads++;throw Error('must not read')}
  await assert.rejects(()=>buildBatchArchive([{result,position:1}],read,marks),/私密素材/)
  await assert.rejects(()=>exportWorkPack(result,{selected:[],safeMode:false,marks}),/私密素材/)
  const id='fixture-original'
  const media={id,source:'upload',原图:'not-a-raster'} as import('../src/types/gallery').PortraitItem
  const selection={portrait:new Set([id]),costume:new Set<string>(),pose:new Set<string>(),drafts:new Set<string>()}
  await assert.rejects(()=>buildPersonalZip({portrait:[media],costume:[],pose:[],drafts:[]},selection,changedPrivacy({},'asset',id,true)),/No portable/)
  assert.equal(reads,0)
})
