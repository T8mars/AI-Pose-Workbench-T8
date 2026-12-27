import { continuationChanges,resumeRows,shootSignature,shootStatus,takenRounds } from '@/lib/shootProgress'
import { takeContinuation } from '@/lib/photoSurvey'
import { t,useLang } from '@/i18n'
import { DirectionCheck } from './DirectionCheck'
import { SerialPermit } from './SerialPermit'
import { newSubmissionLimit } from '@/lib/seedanceBatch'
import { useEffect,useEffectEvent,useMemo,useRef,useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Camera, ChevronRight, Dices, Download, LoaderCircle, Lock, LockOpen, Pin, RotateCw, Trash2 } from 'lucide-react'
import { portraitsQuery,costumesQuery,posesQuery } from '@/api/gallery'
import { useStudio } from '@/store/studioStore'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/notifications'
import type { RecipeState } from '@/types/gallery'
import { isBatchProvider } from '@/lib/seedanceBatch'
import { recipeIsPrivate } from '@/lib/manualPrivacy'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { referenceImageUrl } from '@/lib/recipeImages'
import { independentReferences } from '@/lib/requestReferences'
import { renderReferencePrompt,channelReferencePlan } from '@/lib/referenceRoles'
import { generationPreflight } from '@/lib/generationPreflight'
import { fanFullCostume } from '@/lib/fanPackStorage'
import { selectCostumeView } from '@/lib/costumeSources'
import { PROVIDER_META } from '@/services/aiGenerator'
import { fillSeriesGap } from '@/lib/seriesRepair'
import { SeriesGapPicker } from './SeriesGapPicker'
import { TrialSetup, TrialGrid } from './TrialGrid'
import { carryTrial, trialArt, trialIssue, directArt, applyArtPreset, defaultArt, normalizeArt, setArtChoice } from '@/lib/photoArt'
import { PhotoArtPanel } from './PhotoArtPanel'
import { ReferenceGalleryPicker } from './ReferenceGalleryPicker'
import { field } from './photoFields'
import { PhotoRange, Mini } from './PhotoRange'
import { seedValid,seedHint,noLocks,photoSlots,lineKey,combinationKey,actionKey,photoTitle,rerollCell,type PhotoRow,type PhotoSlot,type Locks,type Strategy } from '@/lib/photoPlan'
import { accessible, available,buildPools,defaultFilters,indexPools,slotNames,staleInput } from '@/lib/photoPools'
import { currentSeries,readSeries,saveSeries,removeSeries,resolveSeries,buildSeries,seriesLimit,type Series,type PhotoSettings } from '@/lib/photoSeries'

const seedNumber=()=>crypto.getRandomValues(new Uint32Array(1))[0]
const errorText=(e:unknown)=>e instanceof Error?e.message:'无法完成此操作'
const fixed={portrait:true,costume:true,pose:true}
const methods:Record<Strategy,string>={spread:'均匀穿插 · 搭配不重',shuffle:'组合洗牌 · 搭配不重',distinct:'单项不重复',ordered:'按清单顺序配对'}
const presets={person:'固定人像，随机搭配',spring:'春日街拍',costume:'同姿试衣',pose:'同装换姿',scene:'只换场景',repeat:'同组再抽',all:'全部随机'}
type Preset=keyof typeof presets
function defaults(depth:boolean):PhotoSettings{
  return {filters:defaultFilters(),lens:{angle:'正面',full:false,real:false,depth},art:defaultArt(),rounds:8,copies:1,
    seed:seedNumber(),groupSeed:undefined,requirePortrait:false,rebuild:false,mode:'spread',start:'pool',serial:false,repeat:false}
}
function poseFormat({pose}:RecipeState){
  if(!pose)return ''
  if(pose.pose3dOutput)return '3D · '+pose.pose3dOutput
  if(pose.source==='upload')return '自定义'
  return pose.useDepth?'深度图':'白模'
}
function downloadPlan(values:string[][]){
  const csv=values.map(row=>row.map(value=>'"'+(/^[\s]*[=+@-]/.test(value)?"'":'')+value.replace(/"/g,'""')+'"').join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}))
  a.download='T8-写真计划.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1500)
}

export function SlotLock({slot}:{slot:PhotoSlot}){
  const {photoLocks,setPhotoLocks}=useStudio()
  const locked=photoLocks[slot]
  const label=(locked?'解锁':'固定')+slotNames[slot]
  return <button type="button" aria-label={label} title={label+' · 全局随机将保留固定项'} aria-pressed={locked}
    className={cn('grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted',locked&&'bg-emerald-500/15 text-emerald-600')}
    onClick={()=>setPhotoLocks({...photoLocks,[slot]:!locked})}>
    {locked?<Lock className="size-3.5"/>:<LockOpen className="size-3.5"/>}
  </button>
}

export function PhotoDirector({disabled}:{disabled:boolean}){
  const {recipe,apiConfig:config,safeMode,privacyMarks,photoLocks:freeLocks,setPhotoLocks:setFreeLocks,seedanceBatch:queue,
    customFaces,customCostumes,customPoses,fanCostumes,poseDepthMode,customPrompt,applyPhoto,shortcuts}=useStudio()
  const sheet=!!recipe.portrait?.settingCard
  // The fixed card is a two-input flow. Never update the free mix's lock preferences.
  const [sheetLocks,setSheetLocks]=useState<Locks>({portrait:true,costume:true,pose:false})
  const normalLocks=sheet?sheetLocks:freeLocks
  const setLocks=sheet?setSheetLocks:setFreeLocks
  const [open,setOpen]=useState(false)
  const [gap,setGap]=useState<{i:number;slot:PhotoSlot}|null>(null)
  const [picker,setPicker]=useState<PhotoSlot|null>(null)
  const [opts,setOpts]=useState(()=>{
    const init=defaults(poseDepthMode)
    if(sheet){init.lens.angle='*';init.rounds=4}
    return {...init,repeat:photoSlots.every(k=>normalLocks[k])}
  })
  const grid=!!opts.art.grid
  const gridError=trialIssue(opts.art)
  const locks=grid?fixed:normalLocks
  const [draftRows,setRows]=useState<PhotoRow[]>([])
  const [planId,setPlanId]=useState(()=>String(crypto.randomUUID()))
  const progress=queue.shoots?.[planId]
  const rows=useMemo(()=>resumeRows(draftRows,progress),[draftRows,progress])
  type Draft={opts:PhotoSettings;locks:Locks;rows:PhotoRow[];title:string;planId:string}
  const [undo,setUndo]=useState<Draft|null>(null)
  const original=useRef<Draft|null>(null)
  const [title,setTitle]=useState(sheet?'设定卡连拍':'我的写真')
  const [shelf,setShelf]=useState<Series[]>([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [tab,setTab]=useState<'all'|'checked'|'alerts'>('all')
  const [confirm,setConfirm]=useState<'send'|'hold'|null>(null)
  const [cost,setCost]=useState('')
 const [permit,setPermit]=useState('')
  const [saveToFolder,setSaveToFolder]=useState(false)
  const bypass=useRef(false)
  const shelfVersion=useRef(0)
  const inFlight=useRef(false)
  const display=useRef<HTMLDivElement>(null)
  const settingsPane=useRef<HTMLDivElement>(null)
  const snapshot=useRef({recipe,config,customPrompt,locks,safeMode})
  const p=useQuery({...portraitsQuery,enabled:open})
  const c=useQuery({...costumesQuery,enabled:open})
  const a=useQuery({...posesQuery,enabled:open})
  const catalog=useMemo(()=>({
    portrait:[...p.data||[],...customFaces.items].filter(x=>accessible(x,safeMode,privacyMarks)),
    costume:[...c.data||[],...customCostumes.items,...fanCostumes.items].filter(x=>accessible(x,safeMode,privacyMarks)),
    pose:[...a.data?.items||[],...customPoses.items].filter(x=>accessible(x,safeMode,privacyMarks)),
  }),[p.data,c.data,a.data,customFaces.items,customCostumes.items,customPoses.items,fanCostumes.items,privacyMarks,safeMode])
  const items=useMemo(()=>available(catalog,opts.lens),[opts.lens,catalog])
  const lang=useLang()
  const {pools,missing}=useMemo(()=>buildPools(recipe,items,opts.filters,locks,shortcuts.data,lang),[recipe,items,opts.filters,locks,shortcuts.data,lang])
  const cap=useMemo(()=>seriesLimit(recipe,pools,opts,locks),[recipe,pools,opts,locks])
  const provider=config.activeProvider
  const batch=isBatchProvider(provider)
  const blocked=recipeIsPrivate(recipe,privacyMarks)||safeMode&&recipeHasRestrictedReference(recipe)
  const setup=(patch:Partial<PhotoSettings>,clear=true)=>{
    setGap(null);setOpts(current=>({...current,...patch}))
    setConfirm(null);setError('')
    if(clear){
      if(rows.length)setUndo({opts,locks,rows,title,planId})
      setRows([]);setTab('all')
    }
  }
  function changeLocks(next:Locks){
    if(photoSlots.some(k=>next[k]!==normalLocks[k]))setLocks(next)
  }
  function restoreLocks(settings:PhotoSettings,target:Locks){
    // Grid locks are temporary; don't write them to studio lock preferences.
    if(settings.art.grid){
      if(!grid)original.current={opts,locks,rows,title,planId}
      bypass.current=locks!==fixed
      return
    }
    const changed=photoSlots.some(k=>target[k]!==normalLocks[k])
    bypass.current=changed||normalLocks!==locks
    if(changed)setLocks(target)
  }
  function restoreUndo(){
    if(!undo)return
    restoreLocks(undo.opts,undo.locks)
    setPlanId(undo.planId);setOpts(undo.opts);setTitle(undo.title);setRows(undo.rows);setTab('all');setUndo(null);setError('');setConfirm(null);moveToPlan()
  }
  function leaveTrial(index?:number){
    const saved=original.current
    if(!saved){
      setup({art:{...opts.art,grid:false},repeat:photoSlots.every(k=>normalLocks[k])})
      return
    }
    const use=index!==undefined
    if(use&&gridError){setError(gridError);return}
    const art=use?carryTrial(saved.opts.art,opts.art,index):saved.opts.art
    restoreLocks(saved.opts,saved.locks)
    setOpts({...saved.opts,art});setRows(saved.rows);setTitle(saved.title);setPlanId(saved.planId)
    setUndo(use?saved:null);setTab('all');setConfirm(null);setError('');setGap(null)
    original.current=null
    if(saved.rows.length)moveToPlan()
    if(use)toast.success(t('景别和灯光已带回原计划。已入队轮次不变，未自动提交。'))
  }
  function toggleGrid(){
    const art=trialArt(opts.art)
    const issue=trialIssue(art)
    if(issue){setError(issue);return}
    if(!independentReferences(recipe).length){setError('请先选好一套参考，再开始四格试拍。');return}
    restoreLocks({...opts,art},fixed)
    setup({art,rounds:4,copies:1,repeat:true,start:'pool',uniqueActions:false,requirePortrait:false,groupSeed:undefined})
    setTitle('四格试拍');setPlanId(crypto.randomUUID());setUndo(null)
  }
  function preset(kind:Preset){
    if(sheet&&kind!=='pose'&&kind!=='scene'&&kind!=='repeat')return
    if(kind==='spring'&&(c.isPending||a.isPending)){setError('正在读取图库，请稍后再选春日街拍。');return}
    const next=defaults(recipe.pose?.useDepth??poseDepthMode)
    next.copies=opts.copies;next.serial=opts.serial
    const change=kind==='pose'||kind==='costume'
    const still=kind==='scene'||kind==='repeat'
    next.repeat=still
    next.requirePortrait=kind==='person'||kind==='spring'
    next.rebuild=change||kind==='scene'
    next.rounds=kind==='repeat'?1:kind==='scene'?4:kind==='spring'?20:opts.rounds
    next.lens.full=!sheet&&!still && kind!=='costume'
    next.lens.real=!still && kind!=='pose'
    if(kind==='spring'){
      next.art=applyArtPreset(next.art,'spring')
      if(c.data&&!catalog.costume.some(x=>x.分类==='春季穿搭')){
        next.filters.costume.categories=['日常休闲']
        toast.info('当前图库没有春季穿搭，已改用日常休闲与全身单人动作。')
      }else{
        next.filters.costume.categories=['春季穿搭']
        next.filters.pose.categories=['全身单人・标准系 / 站姿']
      }
    }
    if(kind==='scene')next.art=setArtChoice(next.art,'scene','random')
    if(change)next.start='new'
    if(sheet){
      if(kind==='pose')next.rounds=4
      next.lens.angle='*'
      if(kind==='pose'&&!recipe.pose)next.start='pool'
    }
    changeLocks(kind==='all'?noLocks:still?fixed:{portrait:true,pose:kind==='costume',costume:kind==='pose'})
    setTitle(sheet&&kind==='pose'?'设定卡连拍':presets[kind])
    setup({...next,uniqueActions:false})
    setOpen(true)
  }
  const resumePreset=useEffectEvent((intent:Preset)=>{if(!blocked)preset(intent)})
  useEffect(()=>{
    // Discard flags left behind by older versions; they don't identify a recipe.
    try{sessionStorage.removeItem('t8-photo-next')}catch{ /* storage unavailable */ }
    const frame=requestAnimationFrame(()=>{
      const intent=takeContinuation(recipe)
      if(intent)resumePreset(intent)
    })
    return ()=>cancelAnimationFrame(frame)
  },[recipe])
  useEffect(()=>{
    if(!open)return
    let active=true
    function refresh(){
      if(inFlight.current)return
      const id=++shelfVersion.current
      void readSeries().then(cards=>{
        if(active&&shelfVersion.current===id)setShelf(cards)
      }).catch(()=>{if(active&&shelfVersion.current===id)setError('读取系列卡失败，请检查本地存储。')})
    }
    refresh()
    window.addEventListener('focus',refresh)
    return ()=>{active=false;window.removeEventListener('focus',refresh)}
  },[open])
  const resetTrial=useEffectEvent(()=>{
    setUndo(null);original.current=null
    if(grid)setOpts(prev=>({...prev,art:{...prev.art,grid:false},repeat:photoSlots.every(k=>normalLocks[k])}))
  })
  useEffect(()=>{
    const old=snapshot.current
    snapshot.current={recipe,config,customPrompt,locks,safeMode}
    if(old.recipe!==recipe||old.config!==config||old.safeMode!==safeMode||old.customPrompt!==customPrompt){
      resetTrial()
    }
    if(old.locks!==locks&&!bypass.current)setOpts(prev=>({...prev,repeat:photoSlots.every(k=>locks[k]),uniqueActions:locks.pose?false:prev.uniqueActions}))
    if(old.recipe!==recipe||old.config!==config||old.customPrompt!==customPrompt||old.safeMode!==safeMode||old.locks!==locks&&!bypass.current){
      setGap(null);setRows([]);setConfirm(null)
    }
    bypass.current=false
  },[recipe,config,customPrompt,locks,safeMode])
  const index=useMemo(()=>open&&rows.length>0?indexPools(pools):null,[pools,open,rows.length])
  const stale=!!index&&rows.some((r,i)=>staleInput(r.recipe,recipe,locks,index,opts.repeat||opts.start==='current'&&i===0,r.missing)||
    (safeMode&&recipeHasRestrictedReference(r.recipe))||recipeIsPrivate(r.recipe,privacyMarks))
  const rendered=useMemo(()=>!open||blocked||stale?[]:rows.map((r,i)=>{
    const refs=channelReferencePlan(config,r.recipe)
    if(r.missing?.length){
      const issue='缺少'+r.missing.map(k=>slotNames[k]).join('、')
      return {...r,prompt:'',preview:'',info:r.queued?t('已入队，原任务不受影响。'):t('未补齐时自动跳过，不占提交名额。'),warnings:[] as string[],issue,refs:[],i}
    }
    if(r.queued){
      const frozen=r.submitted??{prompt:'',preview:'',info:'此前已入队，实际提示词请在批次或历史记录中查看。',warnings:[] as string[]}
      return {...r,...frozen,issue:undefined,refs,i}
    }
    const art=r.note.trim()?{...opts.art,notes:[opts.art.notes,r.note.trim()].filter(Boolean).join('\n')}:opts.art
    const directed=directArt(art,r.recipe,config,opts.rebuild?null:customPrompt,i,rows.length,r.seed??opts.seed,opts.groupSeed??opts.seed,r.decision)
    const prompt=directed.prompt
    const prepared=renderReferencePrompt(config,r.recipe,prompt)
    const run=batch?generationPreflight(config,r.recipe,prompt,1,undefined,{requireKey:false}):undefined
    const warnings=[...directed.warnings]
    if(!opts.rebuild && customPrompt && lineKey(r.recipe)!==lineKey(recipe))warnings.push('已沿用手写词，请复核写死的服装、图号与动作。')
    if(r.recipe.characterAngles?.views.length && provider!=='comfyui')warnings.push('当前常规渠道不会额外发送角色卡多角图。')
    return {...r,review:directed.review,manualHair:directed.manualHair,prompt,preview:prepared.text,info:directed.description,warnings,issue:run?.issue,refs,i}
  }),[open,blocked,stale,rows,opts.art,opts.seed,opts.groupSeed,opts.rebuild,config,customPrompt,batch,provider,recipe])
  const chosen=rendered.filter(r=>r.selected&&!r.queued&&!r.missing?.length)
  const pending=rendered.filter(r=>!r.queued&&!r.missing?.length)
  const gaps=rendered.filter(r=>r.missing?.length)
  const substitutes=gap?(opts.filters[gap.slot].scope==='chosen'?items[gap.slot]:pools[gap.slot]):[]
  const linked=shelf.some(card=>(card.planId??card.id)===planId)
  const keepForLater=chosen.length>0&&chosen.length<pending.length&&!linked
  const stats=progress?shootStatus(progress,queue.batches):undefined
  const signature=useMemo(()=>shootSignature(config,opts,customPrompt,rows),[config,opts,customPrompt,rows])
  const changes=progress?continuationChanges(progress,signature):''
  const total=chosen.length*opts.copies
 const maxNew=opts.serial ? newSubmissionLimit(permit) : undefined
 const sending=Math.min(total,maxNew??total)
  const estimate=(n:number)=>(Number(cost)*n).toFixed(2)
  const estimateText=(held=false)=>!cost.trim()||!Number.isFinite(Number(cost)*total)?'':
    (held?t('暂存不计费'):t('本次预计 {value}',{value:estimate(sending)}))+' · '+t('所选整单预计 {value}（按填写单价）',{value:estimate(total)})
  const invalidCost=!!cost&&(Number(cost)<0||!Number.isFinite(Number(cost))||!Number.isFinite(Number(cost)*total))
  const moveToPlan=()=>requestAnimationFrame(()=>{if(display.current){display.current.scrollTop=0;display.current.scrollIntoView({block:'start'})}})
  function plan(changeSeed=false){
    try{
      if(blocked)throw Error('私密或受限配方不进入写真批次。')
      if(opts.requirePortrait&&locks.portrait&&!recipe.portrait)throw Error('请在「从图库选择」中先指定一张人像。')
      if(missing.length && !opts.repeat)throw Error('指定清单有不可用或被筛选掉的素材：'+missing.map(k=>slotNames[k]).join('、'))
      if(!opts.repeat && !photoSlots.some(k=>!locks[k])){
        throw Error('全部已固定，请切换至同组多轮，或解锁一项')
      }
      if(opts.repeat&&!independentReferences(recipe).length)throw Error('当前配方没有参考图，请先选图。')
      const keepSeries=changeSeed&&rows.some(r=>r.pinned||r.queued)
      const next={...opts,seed:changeSeed?seedNumber():opts.seed,groupSeed:keepSeries?opts.groupSeed??opts.seed:undefined}
      const planned=buildSeries(recipe,pools,next,locks)
      if(!changeSeed && rows.some((r,i)=>r.queued||r.pinned||!r.selected||r.note.trim()||r.decision||lineKey(r.recipe)!==lineKey(planned[i].recipe))
        &&!window.confirm('重新排表会重置勾选、手动调整和逐轮补充，不会取消已提交的任务。继续吗？'))return
      if(changeSeed){
        const keep=rows.map((r,i)=>r.pinned||r.queued?i:-1).filter(i=>i>=0)
        const key=(r:PhotoRow)=>opts.uniqueActions?actionKey(r.recipe.pose):combinationKey(r.recipe)
        const seen=new Set(keep.map(i=>key(rows[i])))
        const spare=planned.filter(r=>!seen.has(key(r)))
        for(const [i,r] of rows.entries()){
          if(keep.includes(i))planned[i]={...r,seed:r.seed??opts.seed}
          else {const replacement=spare.shift();if(!replacement)throw Error('保留项占用了全部可用组合');planned[i]={...replacement,selected:r.selected,note:r.note}}
        }
      }
      if(rows.length)setUndo({opts,locks,rows,title,planId})
      if(!keepSeries)setPlanId(crypto.randomUUID())
      setOpts(next);setRows(planned);setConfirm(null);setError('');setTab('all');moveToPlan()
    }catch(e){setError(errorText(e))}
  }
  function update(index:number,patch:Partial<PhotoRow>){
    setConfirm(null)
    if(tab==='checked'&&patch.selected===false&&chosen.length===1)setTab('all')
    setRows(prev=>prev.map((r,i)=>i===index&&!r.queued?{...r,...patch}:r))
  }
  function reroll(i:number,k:PhotoSlot){
    try{
      const next=rerollCell(rows,i,k,pools[k],seedNumber(),opts.mode==='distinct',opts.start==='new'?recipe:undefined,opts.uniqueActions)
      if(next.exchange>=0&&!window.confirm('当前组合已排满，与第 '+(next.exchange+1)+' 轮交换搭配？'))return
      setUndo({opts,locks,rows,title,planId});setRows(next.rows);setError('');setConfirm(null)
    }catch(e){setError(errorText(e))}
  }
  async function run(fn:()=>Promise<void>){
    if(inFlight.current)return
    inFlight.current=true
    setBusy(true);setError('')
    try{await fn()}catch(e){setError(errorText(e))}finally{inFlight.current=false;setBusy(false);setConfirm(null)}
  }
  function loadCard(card:Series,settingsOnly:boolean){
    void run(async()=>{
      shelfVersion.current++
      const before=snapshot.current
      const latest=await readSeries()
      setShelf(latest)
      if(snapshot.current!==before)throw Error('合成参数已变，请重新选择。')
      restore(currentSeries(latest,card),settingsOnly)
    })
  }
  function deleteCard(card:Series){
    if(!window.confirm('删除系列卡「'+card.name+'」（'+(card.rows.length?card.rows.length+' 轮':'仅设置')+'，'+new Date(card.date).toLocaleString()+'）？已入队的任务不受影响。'))return
    void run(async()=>{
      shelfVersion.current++
      try{setShelf(await removeSeries(card))}
      catch(e){setShelf(await readSeries());throw e}
    })
  }
  function restore(card:Series,settingsOnly:boolean){
    try{
      if(!settingsOnly&&!card.rows.length)throw Error('这张卡只有设置，请选择仅使用设置。')
      if(!settingsOnly&&(!card.locks.portrait&&p.isPending||!card.locks.pose&&a.isPending||!card.locks.costume&&c.isPending)){
        throw Error('正在读取系列所需的图库，请稍后再载入计划。')
      }
      if(sheet&&(!card.locks.portrait||!card.locks.costume))throw Error('设定卡连拍只支持固定角色与服装的计划。')
      const opts={...defaults(poseDepthMode),...card.settings,art:normalizeArt(card.settings.art)}
      const pools=buildPools(recipe,available(catalog,opts.lens),opts.filters,card.locks,shortcuts.data)
      const restored=settingsOnly?[]:resolveSeries(card,recipe,pools.pools,{allowGaps:true})
      restoreLocks(opts,card.locks)
      setup(opts);setPlanId(settingsOnly?crypto.randomUUID():card.planId??card.id);setTitle(card.name);setRows(restored)
      if(restored.length)moveToPlan()
    }catch(e){setError(errorText(e))}
  }
  async function full(input:RecipeState){
    const costume=input.costume
    return costume?.source==='fan'?{...input,costume:selectCostumeView(await fanFullCostume(costume))}:input
  }
  async function submit(hold:boolean){
    if(gridError||(!hold && maxNew===null)||invalidCost||!chosen.length||disabled||stale||!batch||blocked||!queue.ready||!hold&&queue.submissionPaused)throw Error('计划或渠道状态已改变，请重新检查')
    const prepared=[]
    const decoded=new Set<string>()
    const marks=await readPrivacyMarks()
    for(const row of chosen){
      const item=await full(row.recipe)
      if(recipeIsPrivate(item,marks)||safeMode&&recipeHasRestrictedReference(item))throw Error('受限素材，未提交。')
      const check=generationPreflight(config,item,row.prompt,1,undefined,{requireKey:!hold})
      if(check.issue)throw Error('第 '+(row.i+1)+' 轮：'+check.issue)
      for(const ref of independentReferences(item)){
        if(decoded.has(ref.source))continue
        const url=referenceImageUrl(ref.source)
        if(!/^https:/i.test(url)){
          if(!/^\/(?:img|assets|thumbs)\//.test(url)&&!/^data:image\//.test(url))throw Error('参考图路径异常，未提交')
          const img=new Image();img.src=url
          try{await img.decode()}catch{throw Error('第 '+(row.i+1)+' 轮无法读取'+ref.label+'，请重新选择。')}
        }
        decoded.add(ref.source)
      }
      for(let j=0;j<opts.copies;j++){
        const label='第 '+(row.i+1)+' 轮'+(opts.copies>1?' · '+(j+1)+'/'+opts.copies:'')+' · '+photoSlots.map(k=>photoTitle(item[k])).join(' / ')
        prepared.push({recipe:item,prompt:row.prompt,label,manualHair:'manualHair' in row&&row.manualHair,exposure:{round:row.i+1,copy:j+1}})
      }
    }
    if(snapshot.current.recipe!==recipe||snapshot.current.config!==config||snapshot.current.safeMode!==safeMode||snapshot.current.locks!==locks||snapshot.current.customPrompt!==customPrompt)throw Error('合成参数已变，未提交。')
    if(keepForLater) {
      // Persist a restorable, URL-free plan before a partial run; the atomic
      // queue transaction alone owns all claims. A failed send claims nothing.
      const latest=await readSeries()
      if(!latest.some(s=>(s.planId??s.id)===planId)) {
        shelfVersion.current++
        setShelf(await saveSeries((title.trim()||'写真')+' · 续拍',recipe,opts,locks,rows,planId))
      }
    }
    if(snapshot.current.recipe!==recipe||snapshot.current.config!==config||snapshot.current.safeMode!==safeMode||snapshot.current.locks!==locks||snapshot.current.customPrompt!==customPrompt)throw Error('合成参数已变，未提交。')
    const shoot={planId,signature,copies:opts.copies,rounds:rows.length,revision:progress?.receipts.length??0}
    const saved=await queue.drive({director:{shoot,title:title.trim()||'写真计划',rows:prepared,hold,saveToFolder,serial:opts.serial,maxNew:maxNew??undefined}})
    if(!saved)throw Error('计划未写入，检查队列与存储空间。')
    setSaveToFolder(false);setPermit('');setUndo(null);setTab('all')
    setRows(rows.map((r,i)=>{
      if(!r.selected||r.queued||r.missing?.length)return r
      const shot=rendered[i]
      const {prompt,preview,info,warnings}=shot
      const manualHair='manualHair' in shot&&shot.manualHair
      return {...r,selected:false,queued:true,submitted:{prompt,preview,info,warnings,manualHair}}
    }))
    toast.success(hold?'已保存待提交，请在批次区确认':'已加入生成队列')
    setOpen(false)
  }
  const allFixed=photoSlots.every(k=>locks[k])
  const loadingPools=(!locks.portrait&&p.isPending)||(!locks.pose&&a.isPending)||(!locks.costume&&c.isPending)
  const maxRounds=allFixed?100:Math.min(100,cap)
  const invalidRounds=!!grid&&opts.rounds!==4||!Number.isInteger(opts.rounds)||opts.rounds<1||opts.rounds>100
  const overLimit=!invalidRounds&&!loadingPools&&maxRounds>0&&opts.rounds>maxRounds
  const invalidSeed=!seedValid(opts.seed)
  function editRounds(rounds:number){
    if(!grid&&rounds!==opts.rounds)setup({rounds})
  }
  const displayRows=rendered.filter(r=>tab==='all'||(tab==='checked'?r.selected:r.issue||r.warnings.length))
  const alerts=rendered.filter(r=>r.warnings.length||r.issue).length
  const hiddenCount=chosen.length-displayRows.filter(r=>r.selected&&!r.queued).length
  function selectRows(mode:'all'|'none'|'review'|'clearReview'|'trial'){
    const ids=new Set(pending.slice(0,4).map(r=>r.i))
    setRows(rows.map((r,i)=>{
      const review=!!(rendered[i].warnings.length||rendered[i].issue)
      const selected=mode==='trial'?ids.has(i):mode==='review'?review:mode==='clearReview'?r.selected&&!review:mode==='all'
      return {...r,selected:!r.queued&&!r.missing?.length&&selected}
    }))
    setConfirm(null);setError('')
    setTab(mode==='review'||mode==='trial'?'checked':'all')
    moveToPlan()
  }
  const launch=(kind:'send'|'hold')=>{
    if(gridError||!total||invalidCost||kind==='send'&&maxNew===null)return
    if(chosen.some(r=>r.issue)){setError('选中的搭配未通过检查，请先查看待复核项');setTab('alerts');moveToPlan();return}
    setError('');setConfirm(kind)
  }
  return <>
    <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-teal-700/20 bg-linear-to-r from-teal-600/10 to-emerald-400/5 p-3">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-teal-800 text-white"><Camera className="size-5"/></div>
      <div className="min-w-0 flex-1"><b className="text-sm">写真导演</b>
        <p className="text-xs text-muted-foreground">{rows.length?rows.length+' 轮计划 · 已入队 '+rows.filter(r=>r.queued).length+' 轮':'锁定参考 · 自由换样 · 系列拍摄'}</p></div>
      <Button size="sm" variant="outline" onClick={()=>preset(sheet?'pose':'person')} disabled={blocked||busy}>{sheet?t('设定卡连拍'):'固定人像，随机搭配'}</Button>
      <Button size="sm" className="bg-teal-800 text-white hover:bg-teal-700" aria-label="写真导演" onClick={()=>setOpen(true)} disabled={blocked||busy}>
        {rows.length?'查看计划':'写真导演'}<ChevronRight/></Button>
    </div>
    {gap&&open&&!stale&&!blocked&&<SeriesGapPicker slot={gap.slot} round={gap.i+1} items={substitutes} onClose={()=>setGap(null)}
      onSelect={entry=>{
        try{
          const next=fillSeriesGap(rows,gap.i,gap.slot,entry,substitutes,opts,recipe)
          setUndo({rows,opts,locks,title,planId})
          setRows(next.rows);setOpts(next.settings);setConfirm(null);setTab('all');setError('')
          toast.success(t('已替换本轮参考，未提交。要保留调整，请另存系列卡。'))
        }catch(e){return errorText(e)}
      }}/>}
    <Dialog open={open} onOpenChange={next=>{if(!busy){setGap(null);setPicker(null);setConfirm(null);setOpen(next)}}}>
      <DialogContent className="flex h-[94dvh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[min(96vw,92rem)]">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-3 pr-14 md:gap-3 md:px-5 md:pr-14">
          <div className="mr-auto"><DialogTitle className="flex items-center gap-2"><Camera className="size-5 text-teal-600"/>写真导演</DialogTitle>
            <DialogDescription className="sr-only md:not-sr-only md:mt-1 md:text-xs">先选参考和拍摄方向，再挑选要生成的轮次。预览不消耗额度。</DialogDescription></div>
          {undo&&!busy&&!confirm&&<Button size="sm" variant="outline" onClick={restoreUndo}>撤销调整</Button>}
          <span className="max-w-full truncate rounded-full bg-muted px-3 py-1 text-xs md:max-w-xs">{PROVIDER_META[provider].name} · {config.providers[provider].model}</span>
        </div>
        {rows.length>0&&!confirm&&!busy&&<nav aria-label="写真导航" className="flex shrink-0 gap-2 border-b px-4 py-1.5 md:hidden">
          <Button size="sm" className="flex-1" variant="ghost" onClick={()=>settingsPane.current?.scrollIntoView({block:'start'})}>调整设置</Button>
          <Button size="sm" className="flex-1 text-teal-800 dark:text-teal-300" variant="secondary" onClick={()=>{setTab('all');moveToPlan()}}>查看计划 · {rows.length} 轮</Button>
        </nav>}
        <div className={cn('grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(320px,370px)_minmax(0,1fr)] md:overflow-hidden',busy&&'pointer-events-none opacity-60')} inert={busy||!!confirm}>
          <div ref={settingsPane} className="space-y-4 p-4 md:overflow-y-auto md:border-r">
            <div className="flex flex-wrap gap-1.5">{!grid&&(Object.keys(presets) as Preset[]).filter(k=>!sheet||['repeat','scene','pose'].includes(k)).map(k=><Button key={k} size="sm" variant={title===(sheet&&k==='pose'?'设定卡连拍':presets[k])?'default':'outline'} className="px-2 text-xs" disabled={k==='spring'&&(c.isPending||a.isPending)} onClick={()=>preset(k)}>{sheet&&k==='pose'?t('设定卡连拍'):presets[k]}</Button>)}
              {!grid&&<Button size="sm" variant="outline" className="border-teal-700/50 px-2 text-xs" onClick={toggleGrid}>{t('四格试拍')}</Button>}</div>
            {grid&&<TrialSetup art={opts.art} locked={rows.some(r=>r.queued)} exit={()=>leaveTrial()} change={art=>setup({art},false)}/>}
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-semibold tracking-wide text-muted-foreground">01　参考与随机范围</h3>
                <ReferenceGalleryPicker disabled={busy} openSlot={picker} onOpenSlot={setPicker}/></div>
              {sheet&&<div className="flex items-center gap-2 rounded-lg bg-teal-700/10 p-2 text-xs"><Mini item={recipe.portrait} className="size-12 shrink-0 rounded-md"/><div><b>{t('固定角色设定卡')}</b><p>{t('图 1 使用同一张设定卡，图 2 使用本轮姿势。不另加服装或拼图。')}</p></div></div>}
              {grid&&<p className="text-xs text-muted-foreground">{t('试拍固定当前参考。要更换参考范围，请先退出四格。')}</p>}
              {!grid&&photoSlots.filter(k=>!sheet||k==='pose').map(k=><PhotoRange key={k} slot={k} base={recipe[k]} locked={locks[k]} items={items[k]}
                stars={shortcuts.data[k]} choices={pools[k]} filter={opts.filters[k]} change={(locked,filter)=>{
                  const next={...locks,[k]:locked};changeLocks(next)
                  const ordered=sheet&&!locked&&k==='pose'&&filter.scope==='chosen'&&filter.chosen.length>0
                  setup({filters:{...opts.filters,[k]:filter},repeat:photoSlots.every(s=>next[s]),uniqueActions:next.pose?false:opts.uniqueActions,
                    ...(ordered?{start:'pool' as const,mode:'ordered' as const,rounds:Math.min(filter.chosen.length,100)}:{})})
                }}/>)}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label><input type="checkbox" disabled={locks.pose} checked={opts.lens.full} onChange={e=>setup({lens:{...opts.lens,full:e.target.checked}})}/> 全身单人</label>
                <label><input type="checkbox" disabled={locks.costume} checked={opts.lens.real} onChange={e=>setup({lens:{...opts.lens,real:e.target.checked}})}/> 写实穿搭</label>
                <label><input type="checkbox" disabled={locks.pose} checked={locks.pose?!!recipe.pose?.useDepth:opts.lens.depth} onChange={e=>setup({lens:{...opts.lens,depth:e.target.checked}})}/> 深度图</label>
                <select className={cn(field,'w-auto flex-1')} aria-label="姿势参考角度" disabled={locks.pose} value={opts.lens.angle} onChange={e=>setup({lens:{...opts.lens,angle:e.target.value}})}>
                  {['正面','斜侧','侧面','俯视','仰视','*'].map(x=><option key={x} value={x}>{x==='*'?'全部机位':x}</option>)}
                </select>
              </div>
              {!locks.pose&&opts.lens.full&&opts.filters.pose.scope==='custom'&&<div className="flex flex-wrap items-center gap-1.5 text-xs" role="status">
                <span>自定义姿势没有内置的全身分类。</span>
                <Button size="sm" variant="outline" onClick={()=>setup({lens:{...opts.lens,full:false}})}>关闭全身筛选</Button>
              </div>}
              <p className="text-[11px] text-muted-foreground">筛选只改变未固定的候选。固定人像会保留同一张参考，不保证成片五官完全一致。</p>
            </section>
            {customPrompt!==null&&<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!opts.rebuild} onChange={e=>setup({rebuild:e.target.checked},false)}/> 逐轮重建提示词，不沿用手写词</label>}
            <PhotoArtPanel value={opts.art} onChange={art=>{
              if(grid){
                if(art.series){setError('系列一致会固定灯光。请先退出四格试拍。');return}
                art={...art,grid:true,choices:{...art.choices,light:opts.art.choices.light,framing:opts.art.choices.framing}}
              }
              setup({art},false)
            }}/>
            {gridError&&<p role="alert" className="text-xs text-destructive">{t(gridError)}</p>}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground">02　轮数与排表</h3>
              <div className="flex flex-wrap items-center gap-1">
                {[1,4,8,12,20].map(n=><Button disabled={grid} key={n} variant={opts.rounds===n?'default':'outline'} size="sm" className="min-w-8 px-2" aria-pressed={opts.rounds===n} onClick={()=>editRounds(n)}>{n}</Button>)}
                <Input className="h-8 w-16 flex-1 text-xs" type="number" aria-label="计划轮数" disabled={grid} value={Number.isFinite(opts.rounds)?opts.rounds:''} min={1} max={100} aria-invalid={invalidRounds||overLimit} onChange={e=>editRounds(e.currentTarget.valueAsNumber)}/><span>轮</span>
              </div>
              {invalidRounds&&<p role="alert" className="text-xs text-destructive">轮数需为 1–100 的整数</p>}
              {overLimit&&<div className="flex flex-wrap items-center gap-2 text-xs">
                <span role="alert" className="text-destructive">候选不足，请减少轮数或扩大范围。</span>
                <Button size="sm" variant="outline" onClick={()=>editRounds(maxRounds)}>改为 {maxRounds} 轮</Button>
              </div>}
              {allFixed?<p className="rounded-xl bg-muted px-3 py-2 text-xs">同组多轮 · 参考不动，可随机表情、灯光，或按动作脚本逐轮变化。</p>:
                <><select aria-label="去重方式" className={field} value={opts.mode} onChange={e=>setup({mode:e.target.value as Strategy})}>
                  {Object.entries(methods).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select>
                <select aria-label="第一轮" className={field} value={opts.start} onChange={e=>setup({start:e.target.value as PhotoSettings['start']})}>
                  <option value="pool">从候选开始（含当前可选项）</option><option value="new">只要新搭配 · 排除当前组合</option><option value="current">第 1 轮保留当前搭配并计入总轮数</option>
                </select>
                {!locks.pose&&<label className="flex items-start gap-2 rounded-xl bg-muted px-3 py-2 text-xs">
                  <input type="checkbox" className="mt-0.5 accent-teal-700" aria-label={t('按动作去重')} checked={!!opts.uniqueActions} onChange={e=>setup({uniqueActions:e.target.checked})}/>
                  <span><b>{t('按动作去重')}</b><span className="mt-1 block text-muted-foreground">{t('同一动作只抽一个机位。按编号或 3D 场景分组，普通上传按图片区分。')}</span></span>
                </label>}</>}
              <div className="flex items-center gap-2 text-xs">排表种子<Input className="h-8 w-24 flex-1 text-xs" aria-label="排表种子" type="number" min={0} max={4294967295} aria-invalid={invalidSeed} value={Number.isFinite(opts.seed)?opts.seed:''} onChange={e=>{
                  const seed=e.currentTarget.valueAsNumber
                  if(seed!==opts.seed)setup({seed})
                }}/>
                <Button size="sm" variant="outline" aria-label="换排表种子" onClick={()=>setup({seed:seedNumber()})}><Dices/></Button></div>
              {invalidSeed&&<p role="alert" className="text-xs text-destructive">{seedHint}</p>}
              {!allFixed&&!loadingPools&&<p className="text-xs text-muted-foreground">当前最多 {maxRounds.toLocaleString()} 轮 · 种子只复现排表，不控制模型出图。</p>}
              <Button className="w-full bg-teal-800 text-white hover:bg-teal-700" onClick={()=>plan()} disabled={busy||loadingPools||invalidRounds||invalidSeed||overLimit||!!gridError}>预览计划</Button>
              {(p.isError||a.isError||c.isError)&&<p className="text-xs text-destructive">部分图库加载失败，请在设置中检查图库目录。</p>}
            </section>
            <details className="border-t pt-3 text-xs">
              <summary className="cursor-pointer font-semibold">系列卡 · 保存与复用（{shelf.length}）</summary>
              <p className="my-2 text-muted-foreground">本机保存筛选、创意参数和搭配编号。原人像与手写提示词请另存命名草稿。载入不生成。</p>
              <div className="flex gap-2"><Input className="h-8 text-xs" value={title} aria-label="系列名称" maxLength={48} onChange={e=>setTitle(e.target.value)}/>
                <Button size="sm" variant="outline" disabled={busy||invalidRounds||invalidSeed||!!gridError} onClick={()=>void run(async()=>{shelfVersion.current++;setShelf(await saveSeries(title,recipe,opts,locks,rows,planId));toast.success('已保存系列卡')})}>另存</Button></div>
              {shelf.map(s=><div className="mt-2 flex flex-wrap items-center gap-1 border-t pt-2" key={s.id}><b className="w-full break-all">{s.name} · {s.rows.length?s.rows.length+' 轮':'仅设置'} · {new Date(s.date).toLocaleString()}</b>
                {s.rows.length>0&&<span className="w-full text-xs text-muted-foreground">{(()=>{
                const taken=takenRounds(queue.shoots?.[s.planId??s.id])
                const rest=s.rows.filter((row,i)=>!row.queued&&!taken.has(i+1))
                return '已选 '+rest.filter(row=>row.selected).length+' · 已入队 '+(s.rows.length-rest.length)+' · 剩余 '+rest.length+' 轮'
              })()}</span>}
                <Button size="sm" variant="secondary" disabled={busy||!s.rows.length} onClick={()=>loadCard(s,false)}>载入计划</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={()=>loadCard(s,true)}>仅使用设置</Button>
                <Button size="icon-sm" variant="ghost" aria-label="删除系列卡" disabled={busy} onClick={()=>deleteCard(s)}><Trash2/></Button></div>)}
            </details>
          </div>
          <div ref={display} className="min-w-0 bg-muted/30 p-4 md:overflow-y-auto">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="mr-auto"><h3 className="text-base font-semibold">{title||'我的写真'}</h3>
                <p className="text-xs text-muted-foreground">{rendered.length} 轮 · {alerts} 轮待复核 · {chosen.length} 轮已选</p></div>
              <Button variant="outline" size="sm" disabled={!!gaps.length||!pending.some(r=>!r.pinned)||opts.repeat||opts.mode==='ordered'||opts.mode==='distinct'&&rows.some(r=>r.pinned||r.queued)} onClick={()=>plan(true)}><RotateCw/>重抽未锁定</Button>
              <Button size="sm" variant="outline" disabled={!rendered.length} onClick={()=>downloadPlan([['轮次','人像','服装','姿势','排表种子','实际提示词','警告','状态','阻止提交原因','服装视图','姿势图类型'],...rendered.map(r=>[String(r.i+1),...photoSlots.map(k=>r.recipe[k]?.id||''),String(r.seed??opts.seed),r.preview,r.warnings.join('；'),r.queued?'已入队':r.selected?'已选':'未选',r.issue||'',r.recipe.costume?.selectedView||'',poseFormat(r.recipe)])])}><Download/>清单</Button>
            </div>
            {stale?<p role="alert">计划引用已失效或不可见的素材，请重新预览。</p>:!rendered.length?
              <div className="rounded-2xl border border-dashed bg-background p-5 text-center sm:p-8">
                <div className="mx-auto flex max-w-sm gap-3">{photoSlots.filter(k=>!sheet||k!=='costume').map(k=><div key={k} className="min-w-0 flex-1">
                  <Mini item={locks[k]?recipe[k]:pools[k][0]} className="mb-2 aspect-[4/5] w-full rounded-xl"/>
                  <b className="block text-xs">{slotNames[k]}</b><span className="text-xs text-muted-foreground">{locks[k]?'固定':pools[k].length+' 个候选'}</span></div>)}</div>
                <h3 className="mt-6 font-semibold">先看搭配，再开始拍摄</h3>
                <p className="mx-auto mt-2 max-w-sm text-xs leading-6 text-muted-foreground">点击「预览计划」查看每轮参考和实际提示词。可钉选保留、逐格换图，或只提交最喜欢的几轮。</p>
                <p className="mt-4 text-xs text-teal-700 dark:text-teal-300">此处为候选示意，不是生成结果。</p>
              </div>:
              <>
                {!!gaps.length&&<div role="status" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs">
                  <p className="mr-auto break-words">{t('第 {n} 轮参考不可用，保留原轮号。本次不会提交这些轮次。',{n:gaps.map(r=>r.i+1).join('、')})}</p>
                  <Button size="sm" variant="outline" onClick={()=>{setTab('alerts');moveToPlan()}}>{t('查看缺项')}</Button>
                </div>}
                {grid&&<TrialGrid art={opts.art} rows={rows} carry={leaveTrial} toggle={i=>update(i,{selected:!rows[i].selected})}/>}
                {stats && <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border p-2 text-xs">
                  <span>已关联 {stats.planned} 份 · 已出图 {stats.done} · 待提交或进行中 {stats.pending} · 待处理或已跳过 {stats.attention}{stats.archived?' · 已移出队列 '+stats.archived:''}</span>
                  {!!pending.length&&<Button size="sm" disabled={busy} variant="secondary" onClick={()=>selectRows('all')}>选中剩余 {pending.length} 轮</Button>}
                  <span>已入队轮次不会重发。失败、跳过及待确认项请回原批次处理。</span>
                  {changes&&<span role="status">与上次不同：{changes}。只影响未入队轮次。</span>}
                </div>}
                <div className="mb-3 flex flex-wrap gap-1">
                  {(['all','checked','alerts'] as const).map(t=><Button size="sm" key={t} variant={tab===t?'secondary':'ghost'} onClick={()=>setTab(t)}>{{all:'全部',checked:'已选',alerts:'待复核'}[t]}</Button>)}
                  {tab==='alerts'?<>
                    <Button size="sm" className="ml-auto" variant="outline" disabled={!alerts} onClick={()=>selectRows('review')}>仅选待复核</Button>
                    <Button size="sm" variant="outline" disabled={!alerts} onClick={()=>selectRows('clearReview')}>排除待复核</Button>
                  </>:<>
                    <Button className="ml-auto" variant="ghost" size="sm" disabled={!pending.length} onClick={()=>selectRows(chosen.length?'none':'all')}>{chosen.length?'全不选':'全选'}</Button>
                    {chosen.length>0&&chosen.length<pending.length&&<Button size="sm" variant="ghost" onClick={()=>selectRows('all')}>全选</Button>}
                    <Button size="sm" variant="outline" disabled={!pending.length} onClick={()=>selectRows('trial')}>先试 4 轮</Button>
                  </>}
                </div>
                <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,274px),1fr))]">
                {displayRows.map(r=><article key={r.i} className={cn('min-w-0 rounded-2xl border bg-background p-3',r.selected&&'border-teal-600/50',r.queued&&'opacity-70')}>
                  <div className="mb-2 flex items-center gap-1">
                    <label className="mr-auto flex items-center gap-2 font-medium"><input type="checkbox" checked={r.selected} disabled={r.queued||!!r.missing?.length} className="size-4 accent-teal-700" onChange={e=>update(r.i,{selected:e.target.checked})}/>第 {r.i+1} 轮</label>
                    {r.queued?<span className="text-xs">已入队</span>:<Button size="sm" aria-pressed={r.pinned} variant={r.pinned?'secondary':'ghost'} disabled={opts.start==='current'&&r.i===0} onClick={()=>update(r.i,{pinned:!r.pinned})}><Pin/>{r.pinned?'已钉选':'钉选'}</Button>}
                    <Button size="sm" variant="outline" disabled={!!r.missing?.length||r.queued&&!r.submitted} onClick={()=>void run(async()=>{
                      if(window.confirm('将本轮参考和提示词送回合成台？不自动生成，原草稿可撤销。')){await applyPhoto(await full(r.recipe),r.prompt,'manualHair'in r&&r.manualHair);setOpen(false)}
                    })}>用此配方</Button>
                  </div>
                  <div className={cn('grid gap-2',sheet?'grid-cols-2':'grid-cols-3')}>{photoSlots.filter(k=>!sheet||k!=='costume').map(k=><button type="button" className="min-w-0 rounded-xl text-left enabled:hover:bg-muted" key={k}
                    aria-label={'第'+(r.i+1)+'轮重抽'+slotNames[k]} title={[photoTitle(r.recipe[k]),k==='pose'?poseFormat(r.recipe):r.recipe.costume&&k==='costume'?r.recipe.costume.selectedView:''].filter(Boolean).join(' · ')}
                    disabled={r.queued||!!r.missing?.length||locks[k]||r.pinned||opts.mode==='ordered'} onClick={()=>reroll(r.i,k)}>
                    <Mini item={r.recipe[k]} className="aspect-[4/5] w-full"/>
                    <span className="mt-1 flex items-center justify-center gap-1 text-xs">{r.queued||locks[k]||r.pinned?<Lock className="size-3"/>:<Dices className="size-3 text-teal-600"/>}{k==='pose'&&r.recipe.pose?.useDepth?'姿势 · 深度':slotNames[k]}</span>
                    <span className="block truncate text-center text-[11px] text-muted-foreground">{photoTitle(r.recipe[k])}</span>
                  </button>)}</div>
                  {!r.queued&&r.missing?.map(k=><Button size="sm" className="mt-2 mr-1" key={k} onClick={()=>setGap({i:r.i,slot:k})}>{t('补齐{slot}',{slot:t(slotNames[k])})}</Button>)}
                  <p className="mt-2 line-clamp-2 text-xs" title={r.info}>{r.info}</p>
                  {r.issue&&<p className="mt-1 text-xs text-destructive">{r.issue}</p>}
                  {!!r.warnings.length&&<p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{r.warnings.map(w=>t(w)).join(' ')}</p>}
                  {'review' in r&&r.review&&<DirectionCheck review={r.review} change={decision=>{
                    update(r.i,{decision})
                    if(tab==='alerts')setTab('all')
                  }}/>}
                  {!r.missing?.length&&(!r.queued||r.submitted)&&<details className="mt-2 border-t pt-2 text-xs">
                    <summary className="cursor-pointer font-medium">发送清单与提示词 · {provider==='comfyui'?'工作流':r.refs.length+' 张参考'}</summary>
                    <p className="my-2 text-muted-foreground">{r.refs.map((ref,i)=>'图'+(i+1)+' · '+ref.label).join(' / ')}</p>
                    <textarea className="mb-2 max-h-40 min-h-14 w-full rounded-lg border bg-background p-2" aria-label={'第'+(r.i+1)+'轮补充要求'} placeholder="只补充本轮，如：手包放在长凳上" value={r.note} disabled={r.queued} maxLength={640} onChange={e=>update(r.i,{note:e.target.value,decision:undefined})}/>
                    <p className="whitespace-pre-wrap break-words leading-5">{r.preview}</p>
                    <Button className="mt-2" variant="outline" size="sm" onClick={()=>void run(async()=>{await navigator.clipboard.writeText(r.preview);toast.success('已复制提示词')})}>复制提示词</Button>
                  </details>}
                </article>)}
                </div>
                {!displayRows.length&&<p className="p-6 text-center text-sm">此筛选下暂无搭配。</p>}
              </>}
          </div>
        </div>
        <div className="max-h-[36dvh] shrink-0 space-y-2 overflow-y-auto border-t bg-background px-4 py-3">
          {error&&<p role="alert" className="text-xs text-destructive">{t(error)}</p>}
          {invalidCost&&batch&&<p className="text-xs text-destructive" role="alert">请输入非负的有效单价，或清空单价。</p>}
          {hiddenCount>0&&batch&&<p className="text-xs text-amber-700 dark:text-amber-300" role="status">已选中 {chosen.length} 轮，其中 {hiddenCount} 轮在当前筛选外，提交时也会包含。</p>}
          {batch&&<div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1"><input type="checkbox" aria-label="本批存到文件夹" disabled={!window.batchOutput||busy||!!confirm}
              checked={saveToFolder} onChange={e=>setSaveToFolder(e.target.checked)}/>本批存到文件夹</label>
            <span className="text-muted-foreground">{!window.batchOutput?'仅桌面版可用。':saveToFolder?'确认后选择位置，新建独立目录。私密或受限成片不外存，请留意云同步。':'逐张保存原图，不含配方与密钥。'}</span>
          </div>}
          {confirm&&!!gaps.length&&<p className="text-xs">{t('已跳过缺项：第 {n} 轮。未补齐的轮次不会重新排号。',{n:gaps.map(r=>r.i+1).join('、')})}</p>}
          {confirm&&keepForLater&&<p className="text-xs">将先保存本机续拍系列卡，方便重开后接着拍。不会另存手写提示词。</p>}
          {confirm&&stats&&<p className="text-xs">续拍：仅处理未入队的第 {chosen.map(r=>r.i+1).join('、')} 轮。{changes?'与上次不同：'+changes+'。':'未检测到参数变化。'}</p>}
          {busy?<p className="flex items-center gap-2 text-sm"><LoaderCircle className="size-4 animate-spin"/>正在核对参考与计划…</p>:confirm?
            <div className="flex flex-wrap items-center gap-2"><p className="mr-auto text-sm">{confirm==='send'?'将向 '+PROVIDER_META[provider].name+' 提交，可能产生费用':'仅加入待提交队列，不调用生图接口'}：{chosen.length} 轮 × {opts.copies} = {total} 个任务。{opts.serial?'顺序执行。':'并发执行。'}{confirm==='send'&&sending<total&&('本次只新发前 '+sending+' 项，其余 '+(total-sending)+' 项待确认。')}{estimateText(confirm==='hold')}{chosen.some(r=>r.warnings.length)&&'包含待复核项。'}</p>
            <Button size="sm" variant="outline" onClick={()=>setConfirm(null)}>返回检查</Button>
            <Button size="sm" disabled={disabled||invalidCost||stale||!total||confirm==='send'&&queue.submissionPaused} onClick={()=>void run(()=>submit(confirm==='hold'))}>{confirm==='send'?'确认提交':'确认暂存'}</Button></div>:
          batch?<div className="flex flex-wrap items-center gap-2 text-xs">
            <label>每轮 <select className={cn(field,'w-auto')} aria-label="每轮张数" value={opts.copies} onChange={e=>setup({copies:Number(e.target.value)},false)}>{[1,2,4,8].map(n=><option key={n} value={n}>{n} 张</option>)}</select></label>
            <label><input type="checkbox" checked={opts.serial} aria-label="顺序执行" onChange={e=>setup({serial:e.target.checked},false)}/> 顺序执行</label>
      {opts.serial&&<SerialPermit total={total} value={permit} set={setPermit} />}
            <Input className="h-8 w-24 text-xs" type="number" min={0} step="any" aria-invalid={invalidCost} aria-label="单任务费用" placeholder="单价选填" value={cost} onChange={e=>setCost(e.target.value)}/>
            <b className="mr-auto max-md:w-full">{opts.serial?'顺序':'并发'} · {total} 个任务{!invalidCost&&estimateText()&&' · '+estimateText()}</b>
            <Button size="sm" className="max-md:flex-1" variant="outline" disabled={disabled||invalidCost||!total||stale||!!gridError} onClick={()=>launch('hold')}>保存为待提交</Button>
            <Button size="sm" className="bg-teal-800 text-white hover:bg-teal-700 max-md:flex-1" disabled={disabled||!!gridError||maxNew===null||invalidCost||!total||stale||queue.submissionPaused} onClick={()=>launch('send')}>提交所选</Button>
          </div>:<p className="text-xs">当前渠道可预览和逐轮使用配方。批量执行请在合成台选择真真 AI 或 RunningHub。</p>}
          {total>70&&<p className="text-xs text-amber-700 dark:text-amber-300">历史仅保留最近 80 张（含保留图），建议分批提交，并及时归档下载。</p>}
        </div>
      </DialogContent>
    </Dialog>
  </>
}
