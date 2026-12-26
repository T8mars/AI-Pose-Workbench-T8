import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelReferencePlan, referenceDeliveryIssue, referencePromptForRequest, referenceResize, renderReferencePrompt } from '../src/lib/referenceRoles'
import { uploadedReferences } from '../src/lib/recipeImages'
import { generationPreflight } from '../src/lib/generationPreflight'
import { buildStudioRecipePrompt, COMFYUI_WORKFLOW_TEMPLATES, generateCharacterImage } from '../src/services/aiGenerator'
import { prepareSeedanceGeneration } from '../src/services/seedance'
import { prepareRunningHubGeneration, runningHubInputFields } from '../src/services/runningHub'
import { RH_INFO, RH_UPLOAD } from '../src/lib/runningHubEndpoints'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { RecipeState } from '../src/types/gallery'

const media = {
  portrait: 'https://fixture.example/a.png',
  costume: 'https://fixture.example/b.png',
  pose: 'https://fixture.example/c.png',
}
const fixture: RecipeState = {
  portrait: uploadedReferences('Face',media.portrait,80,80,200).portrait,
  costume: uploadedReferences('Outfit',media.costume,80,80,200).costume,
  pose: uploadedReferences('Pose',media.pose,80,80,200).pose,
  extraImages: [],
}
const prompt = 'Keep 图2 and 图11. Outfit: [[ref:costume]]；Pose：[[ref:pose]].'
const noFace = { ...fixture, portrait: null }
const gptConfig = () => {
  const config = structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider = 'gpt'
  config.providers.gpt.baseUrl = 'https://fixture.example/v1'
  config.providers.gpt.apiKey = 'synthetic'
  config.gptParams.endpointMode = 'images_edits_json'
  config.imagePassMode = 'url'
  config.sendStitchedSheet = false
  config.useProxy = false
  return config
}

test('stable role marks only are substituted in the array order after changing slots; source text is unchanged', () => {
  const cfg = gptConfig()
  assert.equal(renderReferencePrompt(cfg, fixture, prompt).text, 'Keep 图2 and 图11. Outfit: 图2；Pose：图3.')
  assert.equal(renderReferencePrompt(cfg, noFace, prompt).text, 'Keep 图2 and 图11. Outfit: 图1；Pose：图2.')
  assert.match(prompt, /\[\[ref:costume\]\]/)
  assert.match(buildStudioRecipePrompt(fixture,cfg), /\[\[ref:portrait\]\]/)
  cfg.activeProvider = 'qwen'
  cfg.sendStitchedSheet = true
  assert.equal(channelReferencePlan(cfg, fixture).length, 3)
  cfg.activeProvider = 'seedance'
  assert.equal(channelReferencePlan(cfg, fixture).at(-1)?.kind, 'sheet')
})

test('actual GPT request uses its filled reference list and locally blocks unresolved roles and missing source', async t => {
  const cfg = gptConfig()
  const fetch = t.mock.method(globalThis,'fetch',async () => Response.json({data:[{b64_json:'AA=='}]}))
  await assert.rejects(generateCharacterImage({recipe:{...noFace,pose:null},prompt,config:cfg}), /引用缺少「姿势」/)
  assert.equal(fetch.mock.callCount(),0)
  const corrupt = {...noFace,pose:{...noFace.pose!,原图:'',缩略图:''}}
  await assert.rejects(generateCharacterImage({recipe:corrupt,prompt,config:cfg}), /缺少图片文件/)
  assert.equal(fetch.mock.callCount(),0)
  await generateCharacterImage({recipe:noFace,prompt,config:cfg})
  const body = JSON.parse((fetch.mock.calls[0].arguments[1] as RequestInit).body as string)
  assert.deepEqual(body.images, [{image_url:media.costume},{image_url:media.pose}])
  assert.equal(body.prompt, 'Keep 图2 and 图11. Outfit: 图1；Pose：图2.')
})

test('MiniMax uses actual Picture tags only for inserted slots; literal picture phrases stay untouched', async t => {
  const cfg = gptConfig()
  cfg.activeProvider = 'seedance'
  cfg.providers.seedance.model = 'minimax-h3-image'
  cfg.providers.seedance.apiKey = 'synthetic-seedance'
  const fetch = t.mock.method(globalThis,'fetch',async () => { throw new Error('unexpected upload') })
  // Neutral HTTPS references are passed through, no task is submitted.
  const prepared = await prepareSeedanceGeneration({recipe:noFace,prompt,config:cfg})
  assert.match(JSON.stringify(prepared.payload), /Keep 图2 and 图11\. Outfit: <Picture 1>；Pose：<Picture 2>/)
  const missing = {...noFace,costume:null}
  assert.match(generationPreflight(cfg,missing,prompt,1).issue || '', /引用缺少「服装」/)
  await assert.rejects(prepareSeedanceGeneration({recipe:missing,prompt,config:cfg}), /引用缺少「服装」/)
  assert.equal(fetch.mock.callCount(),0)
})

test('Comfy role indices come from actual Qwen encoder ports, not node IDs or picker order', () => {
  const cfg = gptConfig()
  cfg.activeProvider = 'comfyui'
  const template = COMFYUI_WORKFLOW_TEMPLATES.qwen21_2img
  cfg.comfyuiParams = {...cfg.comfyuiParams,...template.defaults,inputMode:'i2i',workflowJson: JSON.stringify(template.workflow)}
  const input = {...fixture,costume:null}
  assert.equal(referencePromptForRequest(cfg,input,'P=[[ref:portrait]], S=[[ref:pose]]; 图8 untouched'), 'P=图2, S=图1; 图8 untouched')
  const ambiguous = JSON.parse(cfg.comfyuiParams.workflowJson)
  ambiguous[cfg.comfyuiParams.promptNodeId].class_type='UnknownImagePromptEncoder'
  cfg.comfyuiParams.workflowJson=JSON.stringify(ambiguous)
  assert.throws(()=>referencePromptForRequest(cfg,input,'S=[[ref:pose]]'), /无法核实/)
  assert.match(referenceDeliveryIssue(cfg,fixture) || '',/服装.*未绑定/)
  cfg.comfyuiParams.poseNodeId = cfg.comfyuiParams.portraitNodeId
  assert.match(referenceDeliveryIssue(cfg,input) || '', /不能共用/)
})

test('RunningHub uses unique ordered input declarations and rejects ambiguous nodes before uploading', async t => {
  const nodes = [{nodeId: '51', fieldName: 'prompt', fieldType:'STRING'},
    {nodeId:'02',fieldName:'image2',fieldType:'IMAGE'},{nodeId:'88',fieldName:'image_1',fieldType:'IMAGE'}]
  assert.deepEqual(runningHubInputFields(nodes,2).images.map(node=>node.nodeId), ['88','02'])
  assert.throws(()=>runningHubInputFields([nodes[0],nodes[1],nodes[1]],2), /重复/)
  let first = true
  const calls: string[] = []
  t.mock.method(globalThis,'fetch',async (url: string,init?: RequestInit) => {
    if (url === '/api/proxy') {
      const path = new URL(new Headers(init?.headers).get('x-target-url')!).pathname
      calls.push(path)
      if (path === RH_INFO) return Response.json({code:0,data:{nodeInfoList:first ? nodes : nodes.slice(0,2)}})
      if (path === RH_UPLOAD) return Response.json({code:0,data:{fileName:'neutral-'+calls.length+'.png'}})
      throw new Error('No cloud job may be submitted')
    }
    calls.push(url)
    return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB','base64'))
  })
  const prepared = await prepareRunningHubGeneration({provider:'runninghub-cn',apiKey:'synthetic-hub',recipe:noFace,prompt})
  assert.deepEqual(prepared.payload.nodeInfoList.slice(1).map(input=>input.nodeId), ['88','02'])
  assert.equal(prepared.payload.nodeInfoList[0].fieldValue, 'Keep 图2 and 图11. Outfit: 图1；Pose：图2.')
  assert.deepEqual(calls,[RH_INFO,media.costume,RH_UPLOAD,media.pose,RH_UPLOAD])
  calls.length=0; first=false
  await assert.rejects(prepareRunningHubGeneration({provider:'runninghub-cn',apiKey:'synthetic-hub',recipe:noFace,prompt}), /序号不完整/)
  assert.deepEqual(calls,[RH_INFO])
})

test('size disclosure matches the channel preprocessing instead of guessing remote or crop behavior', () => {
  const cfg = gptConfig()
  assert.deepEqual(referenceResize(cfg,'/fixture.png',1800,900),{width:1800,height:900})
  cfg.imagePassMode='base64'
  assert.deepEqual(referenceResize(cfg,'/fixture.png',1800,900),{width:1024,height:512})
  assert.deepEqual(referenceResize(cfg,'data:image/png;base64,AA==',1800,900),{width:1800,height:900})
  cfg.activeProvider='pixai'
  assert.deepEqual(referenceResize(cfg,'/fixture.png',8000,4000),{width:3999,height:1999})
})

test('both RunningHub regions receive the setting sheet first and the pose second; no old wardrobe goes to any provider', async t => {
  const recipe: RecipeState = {
    ...fixture, costume: null,
    portrait: { ...fixture.portrait!, settingCard: { origin:'local', restricted:false } },
  }
  const inputs = [{nodeId:'19',fieldName:'prompt',fieldType:'STRING'},
    {nodeId:'9',fieldName:'image2',fieldType:'IMAGE'}, {nodeId:'15',fieldName:'image1',fieldType:'IMAGE'}]
  const calls: string[] = []
  t.mock.method(globalThis,'fetch',async (url:string,init?:RequestInit)=>{
    if(url === '/api/proxy') {
      const path = new URL(new Headers(init?.headers).get('x-target-url')!).pathname
      calls.push(path)
      if(path===RH_INFO) return Response.json({code:0,data:{nodeInfoList:inputs}})
      if(path===RH_UPLOAD) return Response.json({code:0,data:{fileName:'chip-'+calls.length+'.png'}})
      throw Error('No real generation requests in this test')
    }
    calls.push(url)
    return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB','base64'))
  })
  const incompatible = {...recipe,costume:fixture.costume}
  for(const provider of ['runninghub-cn','runninghub-global'] as const) {
    const options = {provider,apiKey:'test-only',prompt:'图1是设定卡，图2是姿势。'}
    await assert.rejects(prepareRunningHubGeneration({...options,recipe:incompatible}), /仅发送/)
    assert.equal(calls.length,0)
    const result=await prepareRunningHubGeneration({...options,recipe})
    assert.deepEqual(calls,[RH_INFO,media.portrait,RH_UPLOAD,media.pose,RH_UPLOAD])
    assert.deepEqual(result.payload.nodeInfoList.map(row=>[row.nodeId,row.fieldValue]),
      [['19',options.prompt],['15','chip-3.png'],['9','chip-5.png']])
    calls.length=0
  }
  const config=structuredClone(DEFAULT_API_CONFIG)
  config.providers.seedance.apiKey='test-only'
  await assert.rejects(prepareSeedanceGeneration({config,recipe:incompatible,prompt}), /仅发送/)
  await assert.rejects(prepareSeedanceGeneration({config,recipe:{...recipe,pose:null},prompt}), /选择一个姿势/)
  assert.equal(calls.length,0)
})
