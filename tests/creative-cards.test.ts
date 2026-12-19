import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendCreativeCard, applyCreativeToNamed, captureCreativeCard, creativeCardName, creativeCardVisible, creativeDestination, currentCreativeCard, projectCreativeCard, readableCreativeCards } from '../src/lib/creativeCards'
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

test('the workbench option cannot collide with a named draft imported as "current"', () => {
  const targets = [undefined, {id:'current'}, {id:'draft:current'}, {id:'stale'}]
  assert.equal(new Set(targets.map(creativeDestination)).size, targets.length)
  assert.equal(creativeDestination(), 'current')
})

test('an imported replacement matching the old ID and revision still requires new confirmation', async () => {
  const config = fixture()
  const mood = await captureCreativeCard(args('style','Mood','One layer'), capture, config, {}, env)
  const make = (prompt:string) => editNamedDrafts([], {action:'save',id:'current',name:'target',updatedAt:7,
    draft:{recipe:capture,prompt,options:editorOptions(config,true)}})
  const [selected] = make('alpha')
  const replacement = make('bravo')
  assert.equal(selected.bytes, replacement[0].bytes)
  assert.equal(selected.revision, replacement[0].revision)
  assert.throws(()=>applyCreativeToNamed(replacement,selected,mood,{},true,9),/其他页面/)
  const [applied] = applyCreativeToNamed(replacement,structuredClone(replacement[0]),mood,{},true,9)
  assert.equal(applied.draft.prompt, 'bravo')
  assert.equal(applied.draft.options.styleCardNote, 'One layer')
  assert.equal(replacement[0].revision, 1)
})

test('creative-card titles use the actual normalized length and are never silently truncated', async () => {
  const config = fixture()
  const style = (name:string) => captureCreativeCard({kind:'style',name,note:'',privateLocal:false}, capture, config, {}, env)
  assert.equal(creativeCardName('  Ａ\u200b   B '), 'A B')
  for (const bad of ['\u200b','\u2060\u200d','a'.repeat(41)]) await assert.rejects(style(bad),/创作卡名称/)
  assert.equal((await style('🖼'.repeat(40))).name, '🖼'.repeat(40))
  const saved = appendCreativeCard([],await style('Card'))
  const duplicate = await style('Ｃa\u200brd')
  assert.throws(()=>appendCreativeCard(saved,{...duplicate,id:'other'}),/同类同名/)
})
