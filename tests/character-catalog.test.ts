import assert from 'node:assert/strict'
import test from 'node:test'
import { cachedSettingIds, CHAR_ROOT, settingIssue, settingRecipe, settingPrompt, verifyCharacterIndex, restrictedCharacter, settingImage, type CharacterRow } from '../src/lib/characterCatalog'
import { requestReferencePlan } from '../src/lib/requestReferences'
import { recipeHasRestrictedReference } from '../src/lib/generationPrivacy'
import type { RecipeState, PortraitItem } from '../src/types/gallery'

const card = { id:'setting_local_test', settingCard:{origin:'local',restricted:false}, 标题:'蓝外套', 原图:'chart.png' } as PortraitItem
const previous = {
  portrait:{id:'pt'}, costume:{id:'old', 服装名称:'红裙'}, pose:{id:'pose',原图:'img/pose/p.webp',角度:'正面'},
  extraImages:[{id:'other',url:'red.png'}],workflowImages:{extra:'old'},privateLocal:true,
} as unknown as RecipeState

test('a sheet is not a personal face card: two references only, with a reversible intact original', () => {
  const source=structuredClone(previous)
  const selected=settingRecipe(card,source)
  assert.deepEqual(source, previous)
  assert.equal(selected.privateLocal,true)
  assert.deepEqual(requestReferencePlan(selected,false).map(x=>x.label),['角色设定卡','姿势'])
  const prompt=settingPrompt(selected,'自然光')
  assert.match(prompt,/图1.*设定卡/)
  assert.match(prompt,/图2.*动作/)
  assert.doesNotMatch(prompt,/红裙|图3/)
  assert.equal(settingIssue(selected,'runninghub-global'),undefined)
  assert.equal(settingIssue(selected,'runninghub-cn'),undefined)
  assert.equal(settingIssue(selected,'seedance'),undefined)
  assert.ok(settingIssue(selected,'comfyui'))
  assert.ok(settingIssue(selected,'seedance',true))
  assert.ok(settingIssue({...selected,pose:null},'seedance'))
  assert.ok(settingIssue({...selected,extraImages:previous.extraImages},'seedance'))
  assert.ok(settingIssue({...selected,costume:previous.costume},'seedance'))
  assert.throws(()=>settingRecipe(previous.portrait!,source))
})

test('opt-in upstream index cannot silently drift and catalog images cannot choose a different URL', async () => {
  await assert.rejects(verifyCharacterIndex(new ArrayBuffer(0)),/版本不匹配/)
  await assert.rejects(verifyCharacterIndex(new ArrayBuffer(992746)),/校验失败/)
  await assert.rejects(settingImage({id:'char_001',原图:'https://example.com/test.webp'} as CharacterRow,false,true,new AbortController().signal),/路径无效/)
})

test('restricted sheets stay restricted through history / safe-mode changes', () => {
  const row={年龄:'25',标题:'灰色外套',标签:['外套']} as CharacterRow
  assert.equal(restrictedCharacter(row),false)
  assert.equal(restrictedCharacter({...row,年龄:'未知'}),true)
  assert.equal(restrictedCharacter({...row,分类:'泳装'}),true)
  assert.equal(recipeHasRestrictedReference(settingRecipe({...card,settingCard:{origin:'upstream',restricted:true}},{...previous,privateLocal:false})),true)
})

test('sheet downloads are opt-in and bounded; cancellation removes queued work, 503 retries once', async t=>{
  const requests = new Map<string,number>()
  const row = (i:number) => {
    const id = 'char_' + String(i).padStart(3,'0')
    return { id, 缩略图: 'thumbs/character/' + id + '.webp' } as CharacterRow
  }
  const image = new TextEncoder().encode('RIFF0000WEBP')
  let now = 0, peak = 0
  t.mock.method(globalThis, 'fetch', async (url:string, init:RequestInit) => {
    assert.equal(init.credentials,'omit')
    assert.equal(init.referrerPolicy,'no-referrer')
    const id = url.slice(-8,-5)
    requests.set(id,(requests.get(id)??0)+1)
    peak = Math.max(++now,peak)
    await new Promise(resolve=>setTimeout(resolve,12))
    now--
    if(id==='001' && requests.get(id)===1) return new Response('', {status:503})
    if(id==='010') return new Response('', {status:429})
    if(id==='011') return new Response(new Uint8Array(250001))
    return new Response(image)
  })
  const ctrl = new AbortController()
  assert.equal(await settingImage(row(1),true,false,ctrl.signal),undefined)
  assert.equal(requests.size,0)
  const jobs = Array.from({length:8},(_,i)=>settingImage(row(i+1),true,true,ctrl.signal))
  const other=new AbortController()
  const ninth=settingImage(row(9),true,true,other.signal)
  await new Promise(resolve=>setTimeout(resolve,4))
  other.abort()
  await assert.rejects(ninth)
  assert.ok((await Promise.all(jobs)).every(b=>b?.size===12))
  assert.equal(peak,4)
  assert.equal(requests.get('009'),undefined)
  assert.equal(requests.get('001'),2)
  await assert.rejects(settingImage(row(10), true, true, ctrl.signal),/未能读取/)
  assert.equal(requests.get('010'),1)
  await assert.rejects(settingImage(row(11), true, true, ctrl.signal),/文件过大/)
})

test('failed preview is recoverable with a single-card retry; offline reads never send a request', async t=>{
  const calls:RequestCache[]=[]
  const row={id:'char_001',原图:'img/character/char_001.webp',字节数:12} as CharacterRow
  const signal=new AbortController().signal
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.ok(url.endsWith('/img/character/char_001.webp'))
    assert.equal(init.credentials,'omit')
    assert.equal(init.referrerPolicy,'no-referrer')
    assert.equal(init.redirect,'error')
    calls.push(init.cache!)
    return calls.length<=2?new Response('',{status:503}):new Response('RIFF0000WEBP')
  })
  assert.equal(await settingImage(row,false,false,signal),undefined)
  assert.equal(calls.length,0)
  await assert.rejects(settingImage(row,false,true,signal),/未能读取/)
  assert.deepEqual(calls,['default','no-store'])
  const blob=await settingImage(row,false,true,signal,true)
  assert.equal(blob?.type,'image/webp')
  assert.equal(blob?.size,12)
  assert.deepEqual(calls,['default','no-store','no-store'])
})

test('offline badges count complete pinned originals only, not thumbnails, mismatched lengths or HTML fallbacks',async t=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'caches')
  const net=globalThis.fetch
  let requests=0
  t.after(()=>{
    globalThis.fetch=net
    if(old)Object.defineProperty(globalThis,'caches',old)
    else Reflect.deleteProperty(globalThis,'caches')
  })
  globalThis.fetch=async()=>{requests++;throw Error('no network in this test')}
  const blob='RIFF1234WEBPpayload'
  const rows=[1,2,3,4,5].map(n=>({id:'char_00'+n,原图:'img/character/char_00'+n+'.webp',
    缩略图:'thumbs/character/char_00'+n+'.webp',字节数:blob.length} as CharacterRow))
  const map=new Map([
    [CHAR_ROOT+rows[0].原图,blob],[CHAR_ROOT+rows[1].缩略图,blob],
    [CHAR_ROOT+rows[2].原图,blob+'long'],[CHAR_ROOT+rows[3].原图,'<HTML>'.padEnd(blob.length)],
    ['https://invalid.example/'+rows[4].原图,blob],
  ])
  const calls:string[]=[]
  const cache={
    keys:async()=>[...map.keys()].map(url=>({url})),
    match:async(url:string)=>{calls.push(url);return new Response(map.get(url))},
    delete:async(url:string)=>map.delete(url),
  }
  Object.defineProperty(globalThis,'caches',{value:{open:async()=>cache},configurable:true})
  const controller=new AbortController()
  assert.deepEqual([...(await cachedSettingIds(rows,controller.signal))],['char_001'])
  assert.equal(calls.length,3)
  assert.equal(requests,0)
  assert.equal(map.size,3)
  controller.abort()
  await assert.rejects(cachedSettingIds(rows,controller.signal),/aborted/)
})
