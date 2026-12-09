import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_LOCAL_LORA_STRENGTH, deriveLocalLora, localLoraCandidates, localLoraRecipeIssue } from '../src/lib/comfyLocalLora'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
const graph={
 '1': {class_type:'UNETLoader',inputs:{ unet_name:'qwen_image_2.1_int8.safetensors' }},
 '2': {class_type:'LoadImage',inputs:{ image:'current.png' }},
 '3': {class_type:'TextEncodeQwenImage21',inputs:{ prompt:'neutral', 'images.image_1':['2',0] }},
 '4': {class_type:'KSampler',inputs:{ positive:['3',0], model:['1',0], seed:423}},
 '5': {class_type:'SaveImage',inputs:{images:['4',0]}},
}
const params={ ...DEFAULT_API_CONFIG.comfyuiParams, workflowPreset:'custom' as const, inputMode:'i2i' as const, workflowJson:JSON.stringify(graph),
  portraitNodeId:'none',costumeNodeId:'none',poseNodeId:'none',stitchedNodeId:'none',promptNodeId:'3' }
const selection={id:'4', name:'lab-fixture.safetensors',installed:['lab-fixture.safetensors'],strength:DEFAULT_LOCAL_LORA_STRENGTH}
test('derives only selected model link from an I2I Qwen base and records SHA; no fake filename or default assertion',async()=>{
  const next=await deriveLocalLora(params,selection)
  const changed=JSON.parse(next.params.workflowJson)
  assert.equal(changed['99'].inputs.lora_name,selection.name)
  assert.deepEqual(changed['99'].inputs.model,['1',0])
  assert.deepEqual(changed['4'].inputs.model,['99',0])
  assert.deepEqual(changed['2'],graph['2'])
  assert.deepEqual(changed['3'],graph['3'])
  assert.equal(JSON.parse(params.workflowJson)['4'].inputs.model[0],'1')
  assert.match(next.parentSha256,/^[a-f0-9]{64}$/)
  await assert.rejects(()=>deriveLocalLora(params,{...selection,name:'not-installed.safetensors'}),/已经安装/)
  await assert.rejects(()=>deriveLocalLora({...params,inputMode:'t2i'},selection),/不能用基础文生图/)
  const altered=structuredClone(graph);delete altered['3'].inputs['images.image_1']
  assert.equal(localLoraCandidates({...params, workflowJson:JSON.stringify(altered)}).length,0)
})

test('cannot switch protected custom LoRA configuration to external endpoints or upload remote references',async()=>{
  const next=await deriveLocalLora(params,selection)
  const endpoint={ ...DEFAULT_API_CONFIG.providers.comfyui, baseUrl:'/comfy/port/8188' }
  const config={...DEFAULT_API_CONFIG,activeProvider:'comfyui' as const,comfyuiParams:{...next.params,profileLocalOnly:true as const},
    providers:{...DEFAULT_API_CONFIG.providers,comfyui:endpoint}}
  const shape={portrait:null,costume:null,pose:null}
  assert.equal(localLoraRecipeIssue(config,{...shape,extraImages:[{id:'x',name:'local',url:'/img/picture.png'}]},'http://127.0.0.1:4273'),undefined)
  assert.match(localLoraRecipeIssue(config,{...shape,extraImages:[{id:'x',name:'remote',url:'https://example.invalid/picture.png'}]},'http://127.0.0.1:4273') || '',/不读取公网/)
  assert.match(localLoraRecipeIssue(config,shape,'https://site.invalid') || '',/只允许明确端口/)
})
