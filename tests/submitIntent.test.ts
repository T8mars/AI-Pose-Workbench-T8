import { test } from 'node:test'
import assert from 'node:assert/strict'
import {sameIntent, submissionGate, submissionIntent} from '../src/lib/submitIntent'
import type {ApiConfig,RecipeState} from '../src/types/gallery'

test('no repeat create in one burst; a failed write, different payload or explicit later action is not suppressed',()=>{
  let now=123
  const claim=submissionGate(()=>now)
  const accepted=claim(['pose','a'])!
  now+=380
  accepted(true)
  now+=340
  assert.equal(claim(['pose','a']),undefined)
  const another=claim(['pose','b'])!
  assert.ok(another)
  another(false)
  assert.ok(claim(['pose','b']))
  now+=380
  assert.ok(claim(['pose','a']))
})
test('a slow write stays claimed even if a different job finishes first',()=>{
  let time=0
  const start=submissionGate(()=>time)
  const finish=start(['a'])!
  time=3000
  start(['b'])!(true)
  time=6000
  assert.equal(start(['a']),undefined)
  finish(true)
  finish(false)
  assert.equal(start(['a']),undefined)
  time+=651
  start(['a'])!(false)
  start(['a'])!(true)
})
test('intent omits inactive accounts and secrets; changing count, prompt, reference or variant is meaningful',()=>{
  const cfg={activeProvider:'runninghub-cn',providers:{'runninghub-cn':{apiKey:'secret-fixture',model:'app-id'}}} as ApiConfig
  const r={portrait:null,costume:null,pose:{id:'p',体系:'A',原图:'p.png'}} as RecipeState
  const before=submissionIntent(cfg,r,'ready',1)
  assert(!JSON.stringify(before).includes('secret-fixture'))
  assert(sameIntent(before,submissionIntent({...cfg,seedanceParams:{else:{width:200}}},r,'ready',1)))
  for(const change of [submissionIntent(cfg,r,'ready',4),submissionIntent(cfg,r,'changed',1),
    submissionIntent(cfg,r,'ready',1,true),submissionIntent(cfg,{...r,pose:{...r.pose!,useDepth:true}},'ready',1),
    submissionIntent(cfg,{...r,pose:{...r.pose!,原图:'other.png'}},'ready',1)])assert(!sameIntent(before,change))
})

test('submission keys reflect matched ComfyUI views (enabled by default) and changed edit masks',()=>{
  const cfg={activeProvider:'comfyui',providers:{comfyui:{model:'test'}}} as ApiConfig
  const ref={portrait:null,costume:null,pose:null} as RecipeState
  const angle=(png:string)=>[{id:'20',view:{kind:'front' as const,png}}]
  const key=(png:string)=>submissionIntent(cfg,ref,'go',1,false,'',angle(png))
  assert(!sameIntent(key('angle A'),key('angle B')))
  const edit=(maskPng:string)=>submissionIntent(cfg,{...ref,editBranch:{
    target:'mask',restricted:false,parentId:'id',referenceId:'source',width:128,height:128,
    maskPng,localBase:'local',seed:32,checkpoint:'demo',denoise:.6,
  }},'go',1)
  assert(!sameIntent(edit('mask A'),edit('mask B')))
  assert(sameIntent(edit('mask A'),edit('mask A')))
  const rh={activeProvider:'runninghub-cn',providers:{'runninghub-cn':{model:'test'}}} as ApiConfig
  assert(sameIntent(submissionIntent(rh,ref,'go',1),submissionIntent(rh,ref,'go',1,false,'',angle('ignored'))))
})
