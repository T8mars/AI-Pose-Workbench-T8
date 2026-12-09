import assert from 'node:assert/strict'
import test from 'node:test'
import { characterAnglePlan, characterAngleContract, activeCharacterViews, validCharacterViews } from '../src/lib/characterAngles'
import { captureCreativeCard, projectCreativeCard } from '../src/lib/creativeCards'
import { channelReferencePlan, renderReferencePrompt } from '../src/lib/referenceRoles'
import { editorOptions } from '../src/lib/studioDraft'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import { autoDetectComfyMappings } from '../src/services/aiGenerator'
import type { CharacterAngleView, PortraitItem, RecipeState } from '../src/types/gallery'
import type { ParameterWorkflow } from '../src/lib/comfyWorkflowParameters'

const origin='http://127.0.0.1:4173'
const pixel=(fill:string)=>'data:image/png;base64,iVBORw0KGgo'+fill
const main:PortraitItem={id:'char-12',source:'local',原图:'/assets/system-portraits/img/neutral.webp',
  缩略图:'/assets/system-portraits/thumbs/neutral.webp',标题:'中性角色',发型名称:'短发',发长:'短发',分区:'系统',宽:640,高:800,字节数:50000,精选:false,热门:false,检索:'中性'}
const views:CharacterAngleView[]=[
  {kind:'half',png:pixel('FFFF')},{kind:'front',png:pixel('AAAA')},{kind:'side',png:pixel('BBBB')},
]
const recipe:RecipeState={portrait:main,costume:null,pose:null,extraImages:[],characterAngles:{portraitId:main.id,views}}
const loader=(kind:string)=>({class_type:'LoadImageGoohai',inputs:{image:'stale-server-picture.png'},_meta:{studio:{imageRole:'portrait_angle_'+kind}}})
const graph:ParameterWorkflow={
  '1':{class_type:'LoadImage',inputs:{image:'main.png'}},
  '2':{class_type:'LoadImage',inputs:{image:'costume.png'}},
  '3':{class_type:'LoadImage',inputs:{image:'pose.png'}},
  '7':loader('side'),'8':loader('front'),'9':loader('half'),
  '12':{class_type:'TextEncodeQwenImage21',inputs:{prompt:'test','images.image_1':['1',0],'images.image_2':['2',0],'images.image_3':['3',0],
    'images.image_4':['8',0],'images.image_5':['7',0],'images.image_6':['9',0]}},
}
const schemas={LoadImageGoohai:{output:['IMAGE']}}
const config = (wf=graph) => {
  const c=structuredClone(DEFAULT_API_CONFIG)
  c.activeProvider='comfyui';c.providers.comfyui.baseUrl='/comfy/port/8188'
  c.comfyuiParams={...c.comfyuiParams,inputMode:'i2i',workflowJson:JSON.stringify(wf),portraitNodeId:'1',
    costumeNodeId:'2',poseNodeId:'3',promptNodeId:'12',stitchedNodeId:'none'}
  return c
}

test('matching views follow actual identity ports after ordinary slots, not storage order',()=>{
  const plan=characterAnglePlan(config(),recipe,origin,schemas)
  assert.equal(plan.base,'/comfy/port/8188')
  assert.equal(plan.contract.issue,undefined)
  assert.deepEqual(plan.matched.map(x=>[x.kind,x.id,x.index,x.view.png]),[
    ['front','8',4,pixel('AAAA')],['side','7',5,pixel('BBBB')],['half','9',6,pixel('FFFF')]])
  assert.equal(renderReferencePrompt(config(),recipe,'来自[[ref:portrait]]').text,'来自图1')
  assert.deepEqual(characterAnglePlan(config(),{...recipe,characterAngles:undefined},origin,schemas).matched,[])
  assert.deepEqual(characterAnglePlan(config(),{...recipe,characterAngles:{portraitId:main.id,views:views.map(v=>v.kind==='side'?{...v,enabled:false}:v)}},origin,schemas).matched.map(m=>m.kind),['front','half'])
})

test('unverified/remote/single-image channels never forward additional data or promote an angle to the primary slot',()=>{
  const cloud=config();cloud.activeProvider='gpt'
  assert.equal(characterAnglePlan(cloud,recipe,origin).matched.length,0)
  assert.deepEqual(channelReferencePlan(cloud,recipe).map(r=>r.kind),['portrait'])
  const remote=config();remote.providers.comfyui.baseUrl='https://example.invalid'
  assert.equal(characterAnglePlan(remote,recipe,origin,schemas).matched.length,0)
  assert.equal(characterAnglePlan(remote,recipe,origin,schemas).contract.slots.length,3) // explicitly blanked
  const single=structuredClone(graph)
  for(const [id,node] of Object.entries(single)) if(node.class_type==='LoadImageGoohai')delete single[id]
  for(const k of ['images.image_4','images.image_5','images.image_6'])delete single['12'].inputs[k]
  assert.deepEqual(characterAnglePlan(config(single),recipe,origin).contract.slots,[])
  assert.equal(activeCharacterViews({...recipe,portrait:{...main,id:'different-character'}}).length,0)
  assert.equal(characterAnglePlan(config(),recipe,'https://other.invalid').matched.length,0)
})

test('reject disconnected, duplicate, dual-purpose, unsupported and reordered declarations before upload',()=>{
  for (const mutate of [
    (g:ParameterWorkflow)=>delete g['12'].inputs['images.image_4'],
    (g:ParameterWorkflow)=>{g['8']=loader('side')},
    (g:ParameterWorkflow)=>{g['7'].class_type='LoadImage'},
    (g:ParameterWorkflow)=>{g['12'].inputs['images.image_2']=['8',0];g['12'].inputs['images.image_4']=['2',0]},
    (g:ParameterWorkflow)=>{g['13']={class_type:'PreviewImage',inputs:{images:['7',0]}}},
  ]) {
    const invalid=structuredClone(graph);mutate(invalid)
    const result=characterAnglePlan(config(invalid),recipe,origin,schemas)
    assert.ok(result.contract.issue)
    assert.equal(result.matched.length,0)
  }
  assert.ok(characterAngleContract(config().comfyuiParams,{}).issue)
  assert.ok(characterAngleContract({...config().comfyuiParams,inputMode:'t2i'}).issue)
  assert.ok(characterAngleContract({...config().comfyuiParams,costumeNodeId:'8'}).issue)
})

test('workflow import does not consume an auxiliary loader as an ordinary role',()=>{
  const wf={'1':loader('side'),'2':{class_type:'LoadImage',inputs:{image:'main.png'}},'3':{class_type:'CLIPTextEncode',inputs:{text:'ordinary'}}}
  assert.deepEqual(autoDetectComfyMappings(JSON.stringify(wf)),{promptNodeId:'3',portraitNodeId:'2',costumeNodeId:'none',poseNodeId:'none',stitchedNodeId:'none'})
})

test('one card freezes its own views without changing the original draft, and a single-image card clears older views',async()=>{
  const c=config();const draft={recipe,prompt:'untouched prompt',options:editorOptions(c)}
  const card=await captureCreativeCard({kind:'portrait',name:'Character',note:'',privateLocal:false,views,portraitId:main.id},recipe,c,{}, {id:'card',at:1})
  assert.equal(card.kind,'portrait')
  const applied=projectCreativeCard(draft,card,{},true)
  assert.equal(applied.prompt,draft.prompt);assert.equal(applied.options,draft.options)
  assert.deepEqual(applied.recipe.characterAngles,recipe.characterAngles)
  assert.notEqual(applied.recipe.characterAngles?.views,views)
  const solo=await captureCreativeCard({kind:'portrait',name:'Solo',note:'',privateLocal:false,views:[]},recipe,c,{}, {id:'solo',at:1})
  assert.equal(projectCreativeCard(applied,solo,{},true).recipe.characterAngles,undefined)
  await assert.rejects(captureCreativeCard({kind:'portrait',name:'Stale',note:'',privateLocal:false,views,portraitId:'other'},recipe,c,{}, {id:'card',at:1}),/已更换/)
  assert.equal(validCharacterViews([{kind:'front',png:'https://example.invalid/photo.png'}]),false)
  assert.equal(validCharacterViews([{kind:'front',png:pixel('AAAA')},{kind:'side',png:pixel('AAAA')}]),false)
})
