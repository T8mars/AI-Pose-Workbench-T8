import assert from 'node:assert/strict'
import test from 'node:test'
import { comfyProfileReady, makeComfyProfilePermit, makeWorkflowProfile, profileGraphIssue, profileParams, saveWorkflowProfile, switchWorkflowReferences, workflowDependencies } from '../src/lib/comfyWorkflowProfiles'
import { workflowIdentity } from '../src/lib/comfyWorkflowParameters'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'

const t2iGraph = { '1':{class_type:'CLIPTextEncode',inputs:{text:'neutral'}}, '2':{class_type:'SaveImage',inputs:{images:['1',0]}} }
const editGraph = { '3':{class_type:'LoadImage',inputs:{image:'ref.png'}}, '4':{class_type:'LoraLoaderModelOnly',inputs:{lora_name:'local.safetensors',strength_model:0.8}} }
const config = { ...structuredClone(DEFAULT_API_CONFIG), activeProvider:'comfyui' as const }
const options = { ...config.comfyuiParams, workflowPreset:'custom' as const,
  portraitNodeId:'none',costumeNodeId:'none',poseNodeId:'none',stitchedNodeId:'none',promptNodeId:'1' }
const create = (graph:object,inputMode:'i2i'|'t2i') => ({...options, inputMode, workflowJson:JSON.stringify(graph,null,2)})

test('exact API source retained, graph format and input capability separated, credentials are never saved in profiles', async () => {
  const params=create(t2iGraph,'t2i')
  assert.equal(profileGraphIssue(params),undefined)
  assert.match(profileGraphIssue({...params,inputMode:'i2i'}) || '',/没有图片输入/)
  assert.match(profileGraphIssue({...params,workflowJson:'{"nodes":[],"links":[]}'}) || '',/普通画布/)
  assert.match(profileGraphIssue(create({...t2iGraph,...editGraph},'t2i')) || '',/图像或蒙版/)
  const spec={id:'a',name:' draft ',at:42,source:'local-import' as const}
  const profile=await makeWorkflowProfile(params,spec)
  assert.equal(profile.name,'draft')
  assert.equal(profile.params.workflowJson,params.workflowJson)
  assert.match(profile.rawSha256,/^[a-f0-9]{64}$/)
  assert.throws(()=>saveWorkflowProfile([profile],{...profile,id:'b',name:'DRAFT'}),/同名/)
  await assert.rejects(()=>makeWorkflowProfile(create({...t2iGraph,'2':{class_type:'SaveImage',inputs:{api_key:'token-fixture'}}},'t2i'),spec),/疑似密钥/)
  assert.ok(!('apiKey' in profileParams(Object.assign({...params},{apiKey:'fixture'}))))
})

test('named workflows keep prior node images on switch and restore exact references when returning', () => {
  const a=create({...t2iGraph,...editGraph},'i2i')
  const b=create(t2iGraph,'t2i')
  const image={id:'old',name:'numbered',url:'data:image/png;base64,YQ=='}
  const recipe={portrait:null,costume:null,pose:null,extraImages:[image],workflowImages:{'3':image},workflowImagesIdentity:workflowIdentity(a.workflowJson)}
  const out=switchWorkflowReferences(recipe,a,b,[])
  assert.deepEqual(out.recipe.workflowImages,{})
  assert.deepEqual(out.recipe.extraImages,[image])
  assert.equal(out.stashed.length,1)
  const back=switchWorkflowReferences(out.recipe,b,a,out.stashed)
  assert.deepEqual(back.recipe,recipe)
  assert.equal(back.stashed.length,0)
})

test('model and adapter dependency names and strength reflect overrides; current checks bind graph, credentials and mappings', () => {
  const a=create({...t2iGraph,...editGraph},'i2i')
  const next={...a,profileId:'one',parameterOverrides:{workflowId:workflowIdentity(a.workflowJson),values:{'4':{strength_model:0.54}}}}
  assert.equal(workflowDependencies(next)[0].value,'local.safetensors')
  assert.equal(workflowDependencies(next)[0].modelStrength,0.54)
  const ctx={...config,comfyuiParams:next}
  const permit=makeComfyProfilePermit(ctx)
  assert.equal(comfyProfileReady(ctx,permit),true)
  assert.equal(comfyProfileReady({...ctx,comfyuiParams:{...next,portraitNodeId:'3'}},permit),false)
  assert.equal(comfyProfileReady({...ctx,providers:{...ctx.providers,comfyui:{...ctx.providers.comfyui,apiKey:'changed'}}},permit),false)
  assert.equal(comfyProfileReady(ctx),false)
})

test('schema check rejects missing nodes and a different LoRA filename instead of silently changing paths, then passes the exact graph', async () => {
  const { auditComfyWorkflowProfile } = await import('../src/services/aiGenerator')
  const params=create({...t2iGraph,...editGraph},'i2i')
  const cfg={...config,comfyuiParams:params}
  cfg.providers.comfyui.baseUrl='http://127.0.0.1:8188'
  const saved = globalThis.fetch
  const calls:string[]=[]
  let fixture:'missing-node'|'missing-lora'|'valid'='missing-node'
  globalThis.fetch=async (input,init) => {
    const path = new URL(String(input)).pathname
    assert.equal(init?.method ?? 'GET','GET')
    calls.push(path)
    if (path==='/system_stats') return Response.json({system:{comfyui_version:'fixture'}})
    const cls=path.split('/').at(-1)!
    if (fixture==='missing-node' && cls==='LoraLoaderModelOnly') return Response.json({})
    const required = cls==='LoraLoaderModelOnly' ? {lora_name:[[fixture==='valid' ? 'local.safetensors':'wrong-folder/local.safetensors'],{}],strength_model:['FLOAT',{min:-2,max:2}]}
      : cls==='LoadImage' ? {image:[[],{image_upload:true}]} : {}
    return Response.json({[cls]:{input:{required,optional:{}}}})
  }
  try {
    const missing=await auditComfyWorkflowProfile(cfg)
    assert.equal(missing.ok,false)
    assert.ok(missing.errors.some(line=>line.includes('缺少节点') && line.includes('LoraLoaderModelOnly')))
    fixture='missing-lora'
    const wrong=await auditComfyWorkflowProfile(cfg)
    assert.equal(wrong.ok,false)
    assert.ok(wrong.errors.some(line=>line.includes('local.safetensors') && line.includes('不存在')))
    fixture='valid'
    const ready=await auditComfyWorkflowProfile(cfg)
    assert.equal(ready.ok,true,JSON.stringify(ready))
    assert.ok(calls.length>0)
    assert.ok(calls.every(path=>path==='/system_stats'||path.startsWith('/object_info/')))
  } finally { globalThis.fetch=saved }
})
