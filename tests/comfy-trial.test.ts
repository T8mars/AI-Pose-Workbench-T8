import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertTrialChoice, confirmedTrialDiff, graphFixedSeeds, materializeTrialPair, onlyTrialDifference, trialControls, trialEnvironmentIssue, trialSettings } from '../src/lib/comfyTrial'
import { parseParameterWorkflow, workflowIdentity } from '../src/lib/comfyWorkflowParameters'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { ComfyTrialTrace, GenerationHistoryItem } from '../src/types/gallery'

const graph = {
  x: { class_type:'UNETLoader',inputs:{unet_name:'neutral.safetensors'} },
  l: { class_type:'LoraLoaderModelOnly',inputs:{model:['x',0],lora_name:'style-fixture.safetensors',strength_model:0.65} },
  p: { class_type:'CLIPTextEncode',inputs:{text:'A neutral outfit rendering'} },
  m: { class_type:'KSampler',inputs:{model:['l',0],positive:['p',0],seed:71120,steps:9,cfg:2} },
  s: { class_type:'SaveImage',inputs:{images:['m',0]} },
  d: { class_type:'LoraLoaderModelOnly',inputs:{model:['x',0],lora_name:'disconnected.safetensors',strength_model:0.25} },
}
const definitions = {
  KSampler:{input:{required:{seed:['INT',{min:0,max:9007199254740991}],steps:['INT',{min:1,max:40}],cfg:['FLOAT',{min:0,max:10}]}}},
  LoraLoaderModelOnly:{input:{required:{strength_model:['FLOAT',{min:-2,max:2}]}}},
}
const withConfig = () => {
  const config=structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider='comfyui'
  config.providers.comfyui.baseUrl='http://127.0.0.1:18887'
  config.comfyuiParams={...config.comfyuiParams,workflowPreset:'custom',workflowJson:JSON.stringify(graph),promptNodeId:'p',
    randomizeSeed:true,portraitNodeId:'none',poseNodeId:'none',costumeNodeId:'none',stitchedNodeId:'none'}
  return config
}
const choice={nodeId:'l',input:'strength_model',a:0.35,b:0.9}
const empty={portrait:null,costume:null,pose:null}

test('trial config explicitly rejects unsupported routes and missing or nonliteral seeds', () => {
  const c=withConfig()
  assert.equal(trialEnvironmentIssue(c,empty,'http://127.0.0.1:9999'),undefined)
  c.activeProvider='pixai'
  assert.match(trialEnvironmentIssue(c,empty,'') || '',/未接入严格 A\/B/)
  c.activeProvider='comfyui'
  c.providers.comfyui.baseUrl='http://localhost:18887'
  assert.match(trialEnvironmentIssue(c,empty,'') || '',/明确端口/)
  const volatile=parseParameterWorkflow(c.comfyuiParams.workflowJson)!
  volatile.m.inputs.seed=['source',0]
  assert.equal(graphFixedSeeds(volatile),undefined)
})

test('LoRA A/B changes exactly one reachable, typed scalar and keeps the seed fixed', () => {
  const cp=withConfig().comfyuiParams
  const before=cp.workflowJson
  assert.deepEqual(trialControls(cp,definitions).map(row=>row.key),['l.strength_model','m.steps','m.cfg'])
  assertTrialChoice(cp,definitions,choice)
  assert.throws(()=>assertTrialChoice(cp,definitions,{...choice,b:3}),/不同的有效值/)
  assert.throws(()=>assertTrialChoice(cp,definitions,{...choice,nodeId:'d'}),/不同的有效值/)
  assert.throws(()=>assertTrialChoice(cp,definitions,{...choice,nodeId:'m',input:'seed'}),/不同的有效值/)
  const {a,b,seeds}=materializeTrialPair(parseParameterWorkflow(before)!,choice)
  assert.equal(a.l.inputs.strength_model,0.35);assert.equal(b.l.inputs.strength_model,0.9)
  assert.deepEqual(seeds,[{nodeId:'m',input:'seed',value:71120}])
  assert.equal(cp.workflowJson,before)
  assert.ok(onlyTrialDifference(a,b,choice))
  b.p.inputs.text='edited prompt'
  assert.equal(onlyTrialDifference(a,b,choice),false)
  b.p.inputs.text=a.p.inputs.text
  b.m.inputs.seed=1
  assert.equal(onlyTrialDifference(a,b,choice),false)
})

test('the winner can be adopted only from an exact verified pair; other overrides remain intact', () => {
  const cfg=withConfig(), cp=cfg.comfyuiParams
  const identity=workflowIdentity(cp.workflowJson)
  cp.parameterOverrides={workflowId:identity,values:{m:{steps:11,seed:12}}}
  assert.throws(()=>assertTrialChoice({...cp,parameterOverrides:{workflowId:identity,values:{m:{steps:400}}}},definitions,choice),/参数.*不符/)
  const frozen=parseParameterWorkflow(cp.workflowJson)!
  frozen.m.inputs.seed=12
  const {a,b,seeds}=materializeTrialPair(frozen,choice)
  const trace:ComfyTrialTrace={id:'only-fixture',workflowId:identity,side:'B',choice,seeds}
  const adopted=trialSettings(cp,trace)
  assert.deepEqual(adopted.parameterOverrides?.values,{m:{steps:11,seed:12},l:{strength_model:0.9}})
  assert.equal(adopted.randomizeSeed,false)
  assert.equal(cp.randomizeSeed,true)
  assert.equal(cp.parameterOverrides.values.l,undefined)
  const {providers,...settings}=cfg
  const make=(side:'A'|'B',body:typeof a):GenerationHistoryItem=>({
    id:side,createdAt:11,imageUrl:'/neutral.png',model:'local',provider:'comfyui',prompt:'neutral',recipeSummary:'neutral',
    snapshot:{recipe:empty,prompt:'neutral',models:providers,settings,comfyTrial:{...trace,side},submittedWorkflowJson:JSON.stringify(body)},
  })
  assert.ok(confirmedTrialDiff(make('A',a),make('B',b)))
  assert.equal(confirmedTrialDiff(make('A',a),undefined),false)
  b.m.inputs.steps=20
  assert.equal(confirmedTrialDiff(make('A',a),make('B',b)),false)
})
