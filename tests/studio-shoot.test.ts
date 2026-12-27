import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultArt, directArt, setArtChoice, trialArt, normalizeArt, trialIssue } from '../src/lib/photoArt'
import { baseKey, buildSeries, resolveSeries, rowKeys, seriesLimit, type PhotoSettings, type Series } from '../src/lib/photoSeries'
import { fillSeriesGap } from '../src/lib/seriesRepair'
import { actionKey, pickPoses, rerollCell, type PhotoPools } from '../src/lib/photoPlan'
import { defaultFilters, slotCandidates } from '../src/lib/photoPools'
import { galleryMatcher } from '../src/lib/gallerySearch'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import { resumeRows, type ShootProgress } from '../src/lib/shootProgress'
import { requestContinuation, takeContinuation } from '../src/lib/photoSurvey'
import { independentReferences } from '../src/lib/requestReferences'
import type { PoseItem, PortraitItem, CostumeItem, RecipeState } from '../src/types/gallery'

const views=['正面','俯视','仰视','侧面','斜侧']
const shots=Array.from({length:102},(_,g)=>views.map((角度,i)=>({
  id:'p'+g+'-'+i, 原图:'p'+g+'-'+i+'.png', 角度, 姿势名称:'坐姿', 姿势编号:'P'+(g+281),
  分类:'坐姿',体系:'全身单人・标准系',检索:'坐姿 '+角度,
} as PoseItem)))
const costume={id:'one',服装名称:'外套',原图:'cloth.png'} as CostumeItem
const portrait={id:'test',标题:'SAMPLE',原图:'face.png'} as PortraitItem
const recipe:RecipeState={portrait,costume,pose:shots[0][1],extraImages:[]}
const pools:PhotoPools={portrait:[portrait],costume:[costume],pose:shots.flat()}
const locks={portrait:true,costume:true,pose:false}
const settings:PhotoSettings={rounds:100,copies:1,seed:0,start:'pool',mode:'distinct',repeat:false,serial:false,
  filters:defaultFilters(),art:defaultArt(),lens:{angle:'*',full:true,real:false,depth:false},uniqueActions:true}

test('action identity is separate from the camera, image and unlabelled upload identities',()=>{
  const rig=shots[0].map(x=>({...x,source:'upload' as const,pose3dSceneId:'scene',pose3dOutput:'model' as const}))
  const uploads=rig.map(r=>({...r,pose3dSceneId:undefined,pose3dOutput:undefined}))
  assert.deepEqual(['正面','仰视','*'].map(a=>pickPoses(rig,a,false).length),[1,1,5])
  assert.equal(pickPoses(uploads,'仰视',true).length,5)
  assert.equal(new Set(rig.map(actionKey)).size,1)
  assert.equal(new Set(uploads.map(actionKey)).size,5)
  assert.equal(new Set(shots[0].map(actionKey)).size,1)
  assert.notEqual(actionKey(shots[0][0]),actionKey({...shots[0][0],体系:'其他'} as PoseItem))
  assert.equal(pickPoses(rig,'正面',true)[0].useDepth,false)
})
test('camera and scope filters precede the same multilingual multiword matcher',()=>{
  const list=pickPoses(shots.flat(),'俯视',false)
  for(const keyword of ['Ｐ２８１','p281 俯视','坐姿 俯视','正面 坐姿']){
    const result=slotCandidates(list,null,{...defaultFilters().pose,keyword},{starred:[],recent:[]},'zh')
    assert.deepEqual(result.choices,list.filter(galleryMatcher(keyword,'zh')))
    assert.equal(result.choices.length,keyword.startsWith('正面')?0:keyword.startsWith('坐')?102:1)
  }
})
test('all four scheduling modes: 100 distinct actions, no camera fallback when the first is fixed',()=>{
  for(const mode of ['distinct','ordered','shuffle','spread'] as const){
    for(const start of ['pool','new','current'] as const){
      for(let seed=0;seed<30;seed++){
        const rows=buildSeries(recipe,pools,{...settings,seed,mode,start},locks)
        const used=new Set(rows.map(r=>actionKey(r.recipe.pose)))
        assert.equal(used.size,100)
        if(start==='current')assert.equal(rows[0].recipe.pose,recipe.pose)
        if(start==='new')assert.ok(!used.has(actionKey(recipe.pose)))
      }
    }
  }
  const restricted={...pools,pose:shots.slice(0,20).map(group=>group[0])}
  const opts={...settings,start:'current' as const}
  assert.equal(seriesLimit(recipe,restricted,opts,locks),20)
  assert.throws(()=>buildSeries(recipe,restricted,{...opts,rounds:21},locks),/20/)
  assert.equal(seriesLimit(recipe,restricted,{...opts,uniqueActions:false},locks),21)
  const first=buildSeries(recipe,restricted,{...opts,rounds:20},locks)
  const next=rerollCell(first,4,'pose',pools.pose,11,true,undefined,true)
  assert.equal(new Set(next.rows.map(r=>actionKey(r.recipe.pose))).size,20)
  assert.deepEqual(next.rows[0],first[0])
})
test('action dedup does not silently shorten a chosen list, unpin a shot or swap a queued row',()=>{
  const opts=structuredClone(settings)
  opts.filters.pose.scope='chosen'
  opts.mode='ordered';opts.rounds=2
  assert.throws(()=>buildSeries(recipe,{...pools,pose:shots[0]},opts,locks),/清单/)
  const list=[shots[5][2],shots[6][3]]
  const rows=buildSeries(recipe,{...pools,pose:list},opts,locks)
  assert.deepEqual(rows.map(r=>r.recipe.pose),list)
  rows[1].queued=true
  assert.throws(()=>rerollCell(rows,0,'pose',[shots[6][2]],11,false,undefined,true))
})
test('grid works with exact labels, same non-grid direction, and a series lock cannot silently free a light',()=>{
  let art=trialArt(defaultArt())
  art=setArtChoice(art,'scene','random')
  assert.deepEqual(normalizeArt(art),art)
  assert.match(trialIssue({...art,series:true})!,/系列一致/)
  assert.match(trialIssue(setArtChoice(art,'framing','fixed',['全身']))!,/两个不同/)
  assert.equal(trialIssue(art),undefined)
  for(const activeProvider of ['runninghub-cn','runninghub-global','seedance'] as const){
    for(let seed=0;seed<20;seed++){
      const plans=[0,1,2,3].map(i=>directArt(art,recipe,{...DEFAULT_API_CONFIG,activeProvider},null,i,4,seed))
      assert.equal(new Set(plans.map(x=>x.prompt)).size,4)
      assert.equal(new Set(plans.map(x=>x.description.split(' · ')[0])).size,1)
      for(const [i,row]of plans.entries()){
        assert.match(row.description,i<2?/全身/:/半身/)
        assert.match(row.description,i%2?/硬闪/:/窗光/)
      }
    }
  }
  const ordinary={...art,grid:false}
  assert.equal(new Set([0,1,2,3].map(i=>directArt(ordinary,recipe,DEFAULT_API_CONFIG,null,i,4,0).description.split(' · ').slice(-2).join())).size,2)
})
test('handwritten contradictions are advisory, not prompt rewrites or negative-command false positives',()=>{
  for(const [manual,key,val,expected]of [
    ['只拍脸部特写，画面中不能出现身体。','framing','全身',true],
    ['镜头必须正上方垂直向下。','angle','仰拍',true],
    ['不要脸部特写。','framing','全身',false],
    ['避免俯拍，强调手势。','angle','仰拍',false],
    ['保留手部自然动作。','framing','全身',false],
  ]as const){
    const out=directArt(setArtChoice(defaultArt(),key,'fixed',[val]),recipe,DEFAULT_API_CONFIG,manual,0,1,2)
    assert.equal(out.warnings.some(s=>s.includes('冲突：')),expected)
    assert.ok(out.prompt.includes(manual))
  }
  const cfg={...DEFAULT_API_CONFIG,hair:{length:'短发',color:'银灰',style:'',fringe:''}}
  const hair=directArt(defaultArt(),recipe,cfg,'只要乌黑长发。',0,1,3)
  assert.equal(hair.warnings.filter(s=>s.includes('冲突：')).length,2)
  assert.equal(directArt(defaultArt(),recipe,cfg,'避免乌黑长发',0,1,4).warnings.length,0)
})

test('sheet actions are recipe scoped, consumed once; four shots have exactly the two reference slots',()=>{
  const sheet:RecipeState={...recipe,costume:null,portrait:{...portrait,settingCard:{origin:'local',restricted:false}}}
  const opts={...settings,rounds:4,mode:'ordered' as const}
  const four=buildSeries(sheet,{portrait:[sheet.portrait],costume:[null],pose:shots.slice(0,4).map(g=>g[0])},opts,locks)
  for(const [i,row]of four.entries()){
    const refs=independentReferences(row.recipe)
    assert.deepEqual(refs.map(r=>r.kind),['portrait','pose'])
    assert.deepEqual(refs.map(r=>r.source),['face.png',shots[i][0].原图])
    const {prompt}=directArt(trialArt(defaultArt()),row.recipe,DEFAULT_API_CONFIG,null,i,4,1)
    assert.match(prompt,/图1.*设定卡/)
    assert.match(prompt,/图2.*动作/)
    assert.doesNotMatch(prompt,/图3|图4|外套/)
  }
  assert.throws(()=>buildSeries({...sheet,costume},pools,opts,locks),/角色设定/)
  for(const mode of ['pose','repeat','scene','costume']as const){
    requestContinuation(sheet,mode)
    assert.equal(takeContinuation({...sheet}),undefined)
    assert.equal(takeContinuation(recipe),undefined)
    assert.equal(takeContinuation(sheet),mode==='costume'?undefined:mode)
    assert.equal(takeContinuation(sheet),undefined)
    requestContinuation(recipe,mode)
    assert.equal(takeContinuation(recipe),mode)
  }
})
test('loss of one pose preserves 19 original rows and receipt identity; no automatic requeue or substitution',()=>{
  const opts={...settings,rounds:20}
  const original=buildSeries(recipe,pools,opts,locks)
  const card:Series={id:'card',planId:'plan',name:'example',date:1,base:baseKey(recipe),settings:opts,locks,
    rows:original.map((r,i)=>({keys:rowKeys(r),selected:true,pinned:i===10,queued:false,note:'shot '+i}))}
  const receipts=[{batchId:'one',rounds:[1,2,3,4,5],copies:1}]
  const progress={planId:'plan',rounds:20,receipts} as ShootProgress
  for(const lost of [7,2]){
    const pool={...pools,pose:pools.pose.filter(p=>p!==original[lost].recipe.pose)}
    assert.throws(()=>resolveSeries(card,recipe,pool),/删除/)
    assert.throws(()=>resolveSeries(card,{...recipe,pose:shots[0][3]},pool,{allowGaps:true}),/更改/)
    const rows=resumeRows(resolveSeries(card,recipe,pool,{allowGaps:true}),progress)
    assert.deepEqual(rows.filter(r=>r.missing).map(r=>r.note),['shot '+lost])
    assert.deepEqual(rows.map(rowKeys),card.rows.map(r=>r.keys))
    assert.deepEqual(rows[lost].missing,['pose'])
    assert.equal(rows[lost].recipe.pose,null)
    assert.equal(rows[lost].selected,false)
    assert.equal(rows.filter(r=>r.selected).length,lost===7?14:15)
    assert.equal(rows.filter(r=>r.queued).length,5)
    const occupied=new Set(rows.map(r=>actionKey(r.recipe.pose)))
    const spare=pool.pose.find(p=>p&&!occupied.has(actionKey(p)))!
    const fill=()=>fillSeriesGap(rows,lost,'pose',spare,pool.pose,opts,recipe)
    if(lost===2){assert.throws(fill,/已入队/);continue}
    assert.throws(()=>fillSeriesGap(rows,lost,'pose',original[0].recipe.pose!,pool.pose,opts,recipe),/重复/)
    const done=fill()
    assert.equal(done.rows[lost].selected,false)
    assert.equal(done.rows[lost].missing,undefined)
    assert.equal(done.rows[lost].recipe.pose,spare)
    assert.equal(done.rows.filter((r,i)=>r===rows[i]).length,19)
    assert.equal(done.rows[10].pinned,true)
  }
})

test('a per-shot choice is reversible and applied only to the exact reviewed clauses',()=>{
  const art={...setArtChoice(setArtChoice(defaultArt(),'framing','fixed',['全身']),'angle','fixed',['仰拍']),
    notes:'正上方俯拍，手部自然。',script:'目光向前'}
  const config={...DEFAULT_API_CONFIG,hair:{length:'短发',color:'银灰',style:'',fringe:''}}
  const input='只拍脸部特写，乌黑长发。保留耳环，避免俯拍。'
  const before=JSON.stringify([config,art])
  const original=directArt(art,recipe,config,input,0,1,2)
  assert.deepEqual(original.review?.conflicts.map(x=>x.parameter),['全身','仰拍','短发','银灰'])
  const stamp=original.review!.stamp
  const decide=(choice:'manual'|'settings'|'ignore',prompt=input)=>directArt(art,recipe,config,prompt,0,1,2,2,{choice,stamp})
  const param=decide('settings')
  assert.match(param.prompt,/从头顶到鞋底/)
  assert.match(param.prompt,/轻微仰拍/)
  assert.match(param.prompt,/银灰/)
  assert.doesNotMatch(param.prompt,/脸部特写|正上方|乌黑长发/)
  assert.ok(['手部自然','目光向前','保留耳环','避免俯拍'].every(p=>param.prompt.includes(p)))
  const hand=decide('manual')
  assert.ok(hand.prompt.includes(input))
  assert.match(hand.prompt,/正上方俯拍/)
  assert.doesNotMatch(hand.prompt,/从头顶到鞋底|轻微仰拍|短发|银灰/)
  assert.equal(hand.manualHair,true)
  const ignored=decide('ignore')
  assert.equal(ignored.prompt,original.prompt)
  assert.ok(!ignored.warnings.some(s=>s.includes('冲突：')))
  const changed=decide('settings',input+'表情严肃。')
  assert.equal(changed.review?.decision,undefined)
  assert.ok(changed.prompt.includes(input))
  assert.equal(JSON.stringify([config,art]),before)
  assert.deepEqual(directArt(art,recipe,config,input,0,1,2),original)
  for(const text of ['不要脸部特写，避免俯拍','读出“脸部特写”','手臂举高，手指放松','中长发']){
    assert.equal(directArt(setArtChoice(defaultArt(),'framing','fixed',['全身']),recipe,config,text,0,1,2).review,undefined)
  }
})

test('keeping handwriting on row one never leaks to later hair settings or back to the channel',async()=>{
  const {createPhotoBatch}=await import('../src/lib/seedanceBatch')
  const hair={length:'短发',color:'银灰',style:'',fringe:''}
  const settings={hair}
  const batch=await createPhotoBatch({serial:true,hold:true,title:'proof',rows:[
    {recipe,prompt:'乌黑长发',manualHair:true,label:'hand'},
    {recipe,prompt:'银灰短发',label:'default'},
    {recipe,prompt:'银灰短发',label:'default2'},
  ]},async(row,prompt)=>({recipe:row,settings,prompt} as any))
  const [manual,normal,copy]=batch.items.map(item=>item.variant!.snapshot)
  assert.equal(manual.settings.hair,undefined)
  assert.equal(normal.settings.hair,hair)
  assert.equal(normal.settings,copy.settings)
  assert.equal(settings.hair,hair)
  assert.ok(batch.items.every(r=>!r.confirmation))
})
