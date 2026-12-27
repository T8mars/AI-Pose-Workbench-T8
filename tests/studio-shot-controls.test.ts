import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultArt, directArt, shotTrialArt, trialPair } from '../src/lib/photoArt'
import { baseKey, buildSeries, resolveSeries, rowKeys, validSeries, type PhotoSettings, type Series } from '../src/lib/photoSeries'
import { OccupiedRound, replaceSeriesCell } from '../src/lib/seriesRepair'
import { actionKey, pickPoses, type PhotoPools, type PhotoRow } from '../src/lib/photoPlan'
import { cameraOptions, defaultFilters, type Catalog } from '../src/lib/photoPools'
import { chairStoryboard, editShot, moveShot, shotArt, resolveTrialBase, validShot } from '../src/lib/photoShots'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import type { ApiConfig, PoseItem, RecipeState } from '../src/types/gallery'
import { uploadedReferences } from '../src/lib/recipeImages'
import { shootSignature } from '../src/lib/shootProgress'
import { matchesLink, compareDraft } from '../src/lib/seriesDrafts'
import { captureNamedDraft } from '../src/lib/namedDrafts'
import { managedPurpose, purposeIssue, purposeLines, syncPurpose } from '../src/lib/extraPurpose'
import { referenceDeliveryIssue, channelReferencePlan } from '../src/lib/referenceRoles'
import { buildRecipePrompt } from '../src/services/aiGenerator'
import { nearDistance, namedView } from '../src/lib/referenceSimilarity'

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const {portrait,costume}=uploadedReferences('local',png,1,1,68)
const catalog:Catalog={portrait:[portrait],costume:[costume],pose:Array.from({length:66},(_,i)=>
  ['正面','斜侧','俯视','仰视','侧面'].map((view,k):PoseItem=>{
    const code='P'+(320+i)
    const id='t8_editorial_'+code+'_'+['front','diag','top','low','side'][k]
    return {id,分类:'坐姿',体系:'全身单人・标准系',姿势编号:code,姿势名称:'动作'+i,角度:view,
      原图:'assets/system-poses/img/'+id+'.webp',缩略图:'assets/system-poses/thumbs/'+id+'.webp',检索:code+' '+view}
  })).flat()}
const front=pickPoses(catalog.pose,'正面',false)
const base:RecipeState={portrait,costume,pose:front[0],extraImages:[]}
const settings:PhotoSettings={rounds:20,copies:2,seed:11,start:'pool',mode:'distinct',repeat:false,serial:false,
  filters:defaultFilters(),art:defaultArt(),lens:{angle:'正面',full:true,real:false,depth:false},uniqueActions:true}
const pools:PhotoPools={portrait:[portrait],costume:[costume],pose:front}
const locks={portrait:true,costume:true,pose:false}
const original=buildSeries(base,pools,settings,locks)
function card(rows:PhotoRow[],opts=settings):Series{
  return {base:baseKey(base),name:'test',date:1,id:'test',settings:opts,locks,
    rows:rows.map(({recipe,...row})=>({...row,keys:rowKeys({...row,recipe})}))}
}
const spare=front.find(p=>original.every(r=>actionKey(p)!==actionKey(r.recipe.pose)))!
const stars={starred:[],recent:[]}
const views=cameraOptions(catalog,settings.lens,front,base.pose,settings.filters.pose,stars,'zh')
const diagonal=views.find(x=>actionKey(x)===actionKey(original[7].recipe.pose)&&x.角度==='斜侧')!

test('point assignment changes only one round, invalidates its review, preserves its notes and is reversible',()=>{
  const rows=original.slice()
  rows[7]={...rows[7],note:'do not redraw',seed:991,decision:{} as PhotoRow['decision']}
  const {rows:next,settings:s}=replaceSeriesCell(rows,7,'pose',spare,front,settings,base,locks)
  assert.equal(s,settings)
  assert.equal(next.filter((r,i)=>r===rows[i]).length,19)
  assert.equal(next[7].recipe.pose,spare)
  assert.equal(next[7].recipe.portrait,portrait)
  assert.deepEqual([next[7].note,next[7].seed,next[7].decision,next[7].selected],['do not redraw',991,undefined,false])
  assert.equal(rows[7].selected,true)
  assert.throws(()=>replaceSeriesCell(original,7,'pose',original[11].recipe.pose!,front,settings,base,locks),
    (e:unknown)=>e instanceof OccupiedRound&&e.round===12)
  for(const frozen of [{pinned:true},{queued:true},{missing:['pose'] as const}]){
    const copy=original.map((r,i)=>i===7?{...r,...frozen}:r) as PhotoRow[]
    assert.throws(()=>replaceSeriesCell(copy,7,'pose',spare,front,settings,base,locks))
  }
  for(const change of [{mode:'ordered' as const},{repeat:true},{start:'current' as const}]){
    assert.throws(()=>replaceSeriesCell(original,0,'pose',spare,front,{...settings,...change},base,locks))
  }
  assert.throws(()=>replaceSeriesCell(original,7,'pose',spare,front,settings,base,{...locks,pose:true}))
  assert.throws(()=>replaceSeriesCell(original,7,'pose',{...spare},front,settings,base,locks))
})

test('camera override needs a real eligible sibling, does not broaden keywords, and restores as the same camera or a gap',()=>{
  assert.ok(diagonal)
  assert.throws(()=>replaceSeriesCell(original,7,'pose',diagonal,front,settings,base,locks))
  const excluded=cameraOptions(catalog,settings.lens,front,base.pose,{...settings.filters.pose,keyword:'正面'},stars,'zh')
  assert.ok(!excluded.some(p=>p.id===diagonal.id))
  const unrelated=views.find(p=>p.角度==='斜侧'&&actionKey(p)!==actionKey(diagonal))!
  assert.throws(()=>replaceSeriesCell(original,7,'pose',unrelated,front,settings,base,locks,views))
  const {rows}=replaceSeriesCell(original,7,'pose',diagonal,front,settings,base,locks,views)
  assert.ok(rows[7].camera)
  assert.equal(new Set(rows.map(r=>actionKey(r.recipe.pose))).size,20)
  assert.equal(resolveSeries(card(rows),base,pools,{views})[7].recipe.pose?.id,diagonal.id)
  assert.deepEqual(resolveSeries(card(rows),base,pools,{views:excluded,allowGaps:true})[7].missing,['pose'])
  assert.throws(()=>resolveSeries(card(rows),base,pools,{views:excluded}))
})

test('four shots refer to exact poses. Labels, action, notes and overrides follow a moved shot; invalid fields rejected',()=>{
  const board=chairStoryboard(base,catalog.pose,settings)
  assert.deepEqual(board.rows.map(r=>r.recipe.pose?.姿势编号),['P322','P349','P379','P323'])
  const edited=editShot(board.rows,1,{...board.rows[1].shot,expression:'俏皮'})
  const moved=moveShot(edited,1,1,board.settings)
  assert.equal(moved[2].shot?.take,1)
  assert.equal(moved[2].note,edited[1].note)
  assert.equal(shotArt(board.settings.art,moved[2].shot).choices.expression.values[0],'俏皮')
  const saved=card(moved,board.settings)
  assert.equal(validSeries(saved),true)
  const restored=resolveSeries(saved,base,{...pools,pose:catalog.pose})
  assert.deepEqual(restored.map(rowKeys),moved.map(rowKeys))
  assert.deepEqual(restored.map(r=>r.shot),moved.map(r=>r.shot))
  assert.throws(()=>moveShot([{...moved[0],queued:true},...moved.slice(1)],2,1,board.settings))
  assert.throws(()=>chairStoryboard(base,catalog.pose.filter(p=>p.姿势编号!=='P322'),settings))
  assert.equal(validShot({framing:'unknown'},4),false)
  assert.equal(validShot({take:4},4),false)
  saved.rows[2].shot={take:0}
  assert.equal(validSeries(saved),false)
})

test('row trial fixes its actual references, script position and count. A missing source never falls back to the studio',()=>{
  const row=original[7]
  const art=shotTrialArt({...settings.art,script:'first\nsecond',notes:'{{轮次}}/{{总轮数}}'},11,11,7)
  const trial={index:7,total:20,planId:'test',keys:rowKeys(row),note:'local'}
  const opts={...settings,trial,art,repeat:true,rounds:4,uniqueActions:false}
  assert.equal(resolveTrialBase(base,catalog,opts)?.pose?.id,row.recipe.pose!.id)
  const other={...base,pose:null}
  assert.equal(resolveTrialBase(other,{...catalog,pose:[]},opts),null)
  assert.equal(art.script,'second')
  const prompts=[0,1,2,3].map(i=>directArt(art,row.recipe,DEFAULT_API_CONFIG,null,i,4,11,11,undefined,trial).prompt)
  assert.ok(prompts.every(p=>p.includes('8/20')&&p.includes('second')))
  assert.equal(new Set(prompts).size,4)
  assert.equal(new Set(prompts.map((_,i)=>trialPair(art,i).join('/'))).size,4)
})

const lighting={id:'lamp',name:'key',url:png,purpose:'lighting' as const}
const details={id:'belt',name:'belt',url:png,purpose:'accessory' as const}
const regular={...DEFAULT_API_CONFIG,activeProvider:'runninghub-cn' as const}
const mixed={...base,extraImages:[lighting,details]}

test('purpose clauses follow extras after reordering, removal or changing primary slots; protect manual text',()=>{
  const prompt=buildRecipePrompt(mixed)
  assert.match(prompt,/仅参考图4的光线/)
  assert.match(prompt,/仅参考图5的配饰/)
  assert.equal(purposeIssue(mixed,regular,prompt),undefined)
  const swap={...mixed,extraImages:[details,lighting]}
  assert.ok(purposeIssue(swap,regular,prompt))
  const note='个人补充：保留窗外的灯。'
  const synced=syncPurpose(note+'\n'+prompt,swap,regular)
  assert.match(synced,/仅参考图4的配饰/)
  assert.equal(purposeIssue(swap,regular,synced),undefined)
  assert.equal(syncPurpose(synced,swap,regular),synced)
  const fewer={...swap,costume:null,extraImages:[lighting]}
  assert.match(syncPurpose(synced,fewer,regular),/仅参考图3的光线/)
  const plain=syncPurpose(synced,base,regular)
  assert.ok(plain.startsWith(note))
  assert.equal(plain.split('\n').some(managedPurpose),false)
  assert.notEqual(baseKey(mixed),baseKey(swap))
  const allFrames=(recipe:RecipeState)=>original.map(r=>({...r,recipe}))
  const generic={...base,extraImages:[{...lighting,purpose:undefined},details]}
  assert.notDeepEqual(shootSignature(regular,settings,null,allFrames(mixed)).rows,
    shootSignature(regular,settings,null,allFrames(generic)).rows)
  const reworked=directArt(settings.art,mixed,regular,null,0,20,11)
  assert.equal(purposeIssue(mixed,regular,reworked.prompt),undefined)
})

test('collage labels and MiniMax use the transmitted image indices; invalid bindings block before spending',()=>{
  const mini:ApiConfig={...DEFAULT_API_CONFIG,activeProvider:'seedance',sendStitchedSheet:true,providers:{
    ...DEFAULT_API_CONFIG.providers,seedance:{...DEFAULT_API_CONFIG.providers.seedance,model:'minimax-h3-image'}}}
  const lines=purposeLines(mixed,mini)
  assert.match(lines[1],/<Picture 5>/)
  assert.equal(channelReferencePlan(mini,mixed).at(-1)?.kind,'sheet')
  assert.equal(referenceDeliveryIssue(mini,mixed,lines.join('\n')),undefined)
  const comfy:ApiConfig={...mini,activeProvider:'comfyui',comfyuiParams:{...mini.comfyuiParams,inputMode:'i2i',stitchedNodeId:'999'}}
  assert.match(purposeLines(mixed,comfy)[0],/拼图内标注「图4」/)
  for(const bad of [{activeProvider:'pixai' as const},{...comfy,comfyuiParams:{...comfy.comfyuiParams,stitchedNodeId:'none'}},
    {...comfy,comfyuiParams:{...comfy.comfyuiParams,inputMode:'t2i' as const}}]){
    assert.match(purposeIssue(mixed,bad)!,/渠道/)
  }
  assert.ok(purposeIssue({...mixed,extraImages:[lighting,lighting]},regular))
  assert.ok(purposeIssue({...mixed,extraImages:[{...lighting,url:''}]},regular))
  assert.ok(purposeIssue({...mixed,extraImages:[{...lighting,role:'character_sheet'}]},regular))
})

test('optional draft pointers reject stale IDs, invalid revisions and extra data; unlinked legacy plans remain usable',async()=>{
  const old=card(original)
  assert.ok(validSeries(old))
  const link={id:'d',revision:2,updatedAt:3,digest:'a'.repeat(64)}
  assert.ok(validSeries({...old,draft:link}))
  assert.ok(!validSeries({...old,draft:{...link,revision:0}}))
  assert.ok(!validSeries({...old,draft:{...link,url:png}}))
  assert.ok(!matchesLink(link,{...link,digest:'b'.repeat(64)}))
  assert.ok(!matchesLink(link,{...link,id:'old'}))
  const recipe={...base,pose:null}
  const draft=await captureNamedDraft(recipe,'old',regular)
  const row={id:'d',revision:2,updatedAt:3,name:'sample',bytes:1,draft}
  assert.equal(compareDraft(row,recipe,'old',regular).sameBase,true)
  const comparison=compareDraft(row,mixed,'new',regular)
  assert.equal(comparison.sameBase,false)
  assert.ok(comparison.changes.includes('提示词'))
})

test('similarity is an optional conservative pixel hint, not filename or colour-only deduplication',()=>{
  const sample=(value:number,aspect=.75)=>({pixels:new Uint8ClampedArray(24*24*4).fill(value),aspect})
  assert.ok(Number.isFinite(nearDistance(sample(50),sample(52))))
  assert.equal(nearDistance(sample(50),sample(130)),Infinity)
  assert.equal(nearDistance(sample(50),sample(50,.91)),Infinity)
  const edge=sample(50);edge.pixels[14]=180
  assert.equal(nearDistance(sample(50),edge),Infinity)
  assert.deepEqual(namedView('ref_P322-斜侧'),{id:'P322',view:'斜侧'})
  assert.equal(namedView('P322 斜侧 正面'),undefined)
  assert.equal(namedView('sample body'),undefined)
})

test('purpose changes keep plain references with the same name and preserve manual sentences',()=>{
  const one={...lighting,purpose:undefined},two={...one,id:'other'}
  const text=buildRecipePrompt({...base,extraImages:[one,two]})
  const both={...base,extraImages:[lighting,two]}
  const note='我保留这句：融合图4（key）'
  const next=syncPurpose(text+'\n'+note,both,regular)
  assert.ok(next.includes(note))
  assert.equal(next.match(/• 附加参考/g)?.length,1)
  assert.match(next,/• 附加参考：融合图5（key）/)
  assert.match(next,/仅参考图4的光线/)
  const moved=syncPurpose(next,{...both,extraImages:[two,lighting]},regular)
  assert.match(moved,/• 附加参考：融合图4（key）/)
  assert.match(moved,/仅参考图5的光线/)
})
test('a malformed depth source cannot replace a shot with the white-model path',()=>{
  const pose={...front.find(p=>p.姿势编号==='P349')!,useDepth:true,原图:'assets/white.webp'}
  const opts={...settings,lens:{...settings.lens,depth:true}}
  assert.throws(()=>replaceSeriesCell(original,7,'pose',pose,[pose],opts,base,locks),/深度图不可用/)
})
