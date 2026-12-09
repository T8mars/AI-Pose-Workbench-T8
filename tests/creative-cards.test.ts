import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendCreativeCard, applyCreativeToNamed, captureCreativeCard, creativeCardVisible, currentCreativeCard, projectCreativeCard, readableCreativeCards } from '../src/lib/creativeCards'
import { styleCardPrompt, STYLE_PRESETS } from '../src/lib/stylePresets'
import { editorOptions, withEditorOptions } from '../src/lib/studioDraft'
import { editNamedDrafts } from '../src/lib/namedDrafts'
import { uploadedReferences } from '../src/lib/recipeImages'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { RecipeState } from '../src/types/gallery'

const portrait = uploadedReferences('Neutral face','data:image/png;base64,QUJD',70,70,3).portrait
const pose = uploadedReferences('Neutral pose','data:image/png;base64,QUJD',70,70,3).pose
const costume = { ...uploadedReferences('Neutral outfit','data:image/png;base64,QUJD',70,70,3).costume,
  source:'system' as const, 预览图:'assets/system-costumes/img/sample_side.webp',
  原图:'assets/system-costumes/img/sample_side.webp',缩略图:'assets/system-costumes/thumbs/sample_side.webp',
  来源地址:'https://fixture.invalid/?token=private', selectedView:'side',
  views:[{id:'side',label:'侧面',原图:'assets/system-costumes/img/sample_side.webp',预览图:'assets/system-costumes/img/sample_side.webp',缩略图:'assets/system-costumes/thumbs/sample_side.webp'}],
}
const args=(kind:'style'|'costume'|'portrait',name=kind,note='')=>({kind,name,note,privateLocal:false})
const env={id:'creative-fixture-1',at:300}
const capture = { portrait,pose,costume,extraImages:[] } satisfies RecipeState
const fixture=()=>{
  const config=structuredClone(DEFAULT_API_CONFIG)
  config.activeProvider='gpt'
  config.stylePreset='film'
  config.providers.gpt.apiKey='fixed-secret-never-write'
  config.providers.gpt.baseUrl='https://private-connection.invalid/v1'
  return config
}
test('capture copies exactly one layer; sensitive metadata and credential strings are not stored',async()=>{
  const config=fixture()
  const look=await captureCreativeCard(args('costume'),capture,config,{},env)
  assert.equal(look.kind,'costume')
  if (look.kind!=='costume')return
  assert.equal(look.ref.原图,'/assets/system-costumes/img/sample_side.webp')
  assert.equal(look.viewLabel,'侧面')
  assert.doesNotMatch(JSON.stringify(look),/private|portrait|pose|endpoint|apiKey|来源地址|views/)
  const mood=await captureCreativeCard(args('style','warm film','低饱和暖光。'),capture,config,{}, {...env,id:'style-fixture-1'})
  assert.deepEqual(mood.kind==='style'&&mood.style,{preset:'film',note:'低饱和暖光。'})
  await assert.rejects(captureCreativeCard(args('style','warm film','use fixed-secret-never-write'),capture,config,{},env),/包含连接信息/)
  await assert.rejects(captureCreativeCard(args('style','https://private-connection.invalid/v1'),capture,config,{},env),/连接信息/)
  await assert.rejects(captureCreativeCard(args('portrait'),{...capture,portrait:{...portrait,原图:'https://outside.invalid/p.png'}},config,{},env),/本机图片/)
})
test('two independent project drafts keep other reference slots, raw text, and provider state',async()=>{
  const config=fixture()
  const options=editorOptions(config,true)
  const look=await captureCreativeCard(args('costume'),capture,config,{},env)
  const mood=await captureCreativeCard(args('style','light','稍暖色温'),capture,config,{}, {...env,id:'style-1'})
  const sameType=uploadedReferences('Another face','data:image/png;base64,QUJD',70,70,3)
  const a={recipe:{...capture,costume:null},prompt:'A原提示词',options:{...options,stylePreset:'realistic'}}
  const b={recipe:{...capture,portrait:sameType.portrait,pose:sameType.pose,costume:null},prompt:'B原提示词',options:{...options,stylePreset:'anime'}}
  let rows=editNamedDrafts(undefined,{action:'save',id:'a',name:'项目 A',updatedAt:1,draft:a})
  rows=editNamedDrafts(rows,{action:'save',id:'b',name:'项目 B',updatedAt:1,draft:b})
  for (const item of [...rows]) {
    rows=applyCreativeToNamed(rows,item,look,{},true,2)
    const replaced=rows.find(row=>row.id===item.id)!
    rows=applyCreativeToNamed(rows,replaced,mood,{},true,3)
    assert.throws(()=>applyCreativeToNamed(rows,replaced,mood,{},true,4),/其他页面更改/)
  }
  for (const [id,old] of [['a',a],['b',b]] as const) {
    const row=rows.find(row=>row.id===id)!
    assert.equal(row.revision,3)
    assert.deepEqual(row.draft.recipe.pose,old.recipe.pose)
    assert.deepEqual(row.draft.recipe.portrait,old.recipe.portrait)
    assert.equal(row.draft.recipe.costume?.id,costume.id)
    assert.equal(row.draft.prompt,old.prompt)
    const restored=withEditorOptions(config,row.draft.options)
    assert.deepEqual(restored.providers,config.providers)
    assert.equal(restored.stylePreset,'film')
    assert.equal(restored.styleCardNote,'稍暖色温')
    assert.equal(styleCardPrompt(old.prompt!,restored.stylePreset,restored.styleCardNote,true),old.prompt+'\n\n• 风格卡：'+STYLE_PRESETS.film.prompt+' 稍暖色温')
  }
  const face=await captureCreativeCard(args('portrait'),capture,config,{}, {...env,encode: async()=>({url:'data:image/png;base64,QUJD',width:70,height:70,bytes:3})})
  assert.equal(projectCreativeCard(b,face,{},true).recipe.portrait?.id,portrait.id)
  assert.equal(projectCreativeCard(b,face,{},true).recipe.pose?.id,b.recipe.pose.id)
})

test('private marks are rechecked for cards and target drafts; unsafe loaded image URLs are rejected',async()=>{
  const config=fixture()
  const card=await captureCreativeCard(args('costume'),capture,config,{},env)
  const rows=appendCreativeCard(undefined,card)
  const item=currentCreativeCard(rows,card)
  assert(item.bytes>0)
  assert.equal(creativeCardVisible(card,{['asset:'+costume.id]:true},true),false)
  const options=editorOptions(config,true)
  assert.throws(()=>projectCreativeCard({recipe:capture,options,prompt:null},card,{['draft:'+card.id]:true},true),/解锁/)
  assert.equal(projectCreativeCard({recipe:capture,options,prompt:null},card,{['draft:'+card.id]:true},false).recipe.privateLocal,true)
  assert.throws(()=>readableCreativeCards([{ ...card,ref:{...costume,原图:'https://external.invalid/tracking.png'} }]),/无法读取/)
  assert.throws(()=>appendCreativeCard(rows,{...card,id:'new'}),/同类同名/)
})
