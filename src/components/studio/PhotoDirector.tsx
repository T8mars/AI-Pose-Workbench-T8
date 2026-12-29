import { draftOptions,matchesLink,resolveLink,type DraftOption } from '@/lib/seriesDrafts'
import { LightMismatch, PermitSummary, ReferenceTally } from './DirectorReview'
import { ShotRecovery } from './ShotRecovery'
import { useShotRecovery } from './useShotRecovery'
import { recoverCard,differentShots,recoveryKey,sameStyle,type Checkpoint } from '@/lib/shotRecovery'
import { localIdentity } from '@/lib/localIdentity'
import { reuseShots,canReuseShots } from '@/lib/reuseShots'
import { WardrobeTrial } from './WardrobeTrial'
import { canTryClothes,type fittingRows } from '@/lib/wardrobeTrial'
import { directorLocks, changedFixedSlot, directorReview } from '@/lib/directorReview'
import { compactRounds } from '@/lib/shotBatch'
import { BatchLightDialog } from './BatchLightDialog'
import { SeriesInspector } from './SeriesInspector'
import { PlanSurvey } from './PlanSurvey'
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
import { focusReferenceSlot } from '@/lib/focusReferenceSlot'
import { RunningHubPlanCheck } from './RunningHubPlanCheck'
import { isRunningHubProvider } from '@/lib/runningHubEndpoints'
import { referenceImageUrl, validDepthPath } from '@/lib/recipeImages'
import { independentReferences } from '@/lib/requestReferences'
import { renderReferencePrompt,channelReferencePlan } from '@/lib/referenceRoles'
import { generationPreflight } from '@/lib/generationPreflight'
import { fanFullCostume } from '@/lib/fanPackStorage'
import { selectCostumeView } from '@/lib/costumeSources'
import { PROVIDER_META } from '@/services/aiGenerator'
import { ShotEditor } from './ShotEditor'
import { chairStoryboard, editShot, moveShot, resolveTrialBase, shotArt, type Shot } from '@/lib/photoShots'
import { fillSeriesGap, replaceSeriesCell, OccupiedRound } from '@/lib/seriesRepair'
import { SeriesGapPicker } from './SeriesGapPicker'
import { TrialSetup, TrialGrid } from './TrialGrid'
import { carryTrial, shotTrialArt, trialArt, trialIssue, trialPair, directArt, applyArtPreset, defaultArt, normalizeArt, setArtChoice } from '@/lib/photoArt'
import { PhotoArtPanel } from './PhotoArtPanel'
import { ReferenceGalleryPicker } from './ReferenceGalleryPicker'
import { field } from './photoFields'
import { PhotoRange, Mini } from './PhotoRange'
import { seedValid,seedHint,noLocks,photoSlots,lineKey,combinationKey,actionKey,photoTitle,rerollCell,type PhotoRow,type PhotoSlot,type Locks,type Strategy } from '@/lib/photoPlan'
import { accessible, available,buildPools,cameraOptions,defaultFilters,indexPools,slotNames,staleInput } from '@/lib/photoPools'
import { baseKey,rowKeys,currentSeries,readSeries,saveSeries,removeSeries,resolveSeries,buildSeries,seriesLimit,type Series,type DraftLink,type PhotoSettings } from '@/lib/photoSeries'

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

export function PhotoDirector({disabled,locate}:{disabled:boolean;locate?:(batch:string,item:string)=>boolean}){
  const {recipe,apiConfig:config,safeMode,privacyMarks,photoLocks:master,seedanceBatch:queue,
    customFaces,customCostumes,customPoses,fanCostumes,poseDepthMode,customPrompt,applyPhoto,shortcuts,restoreNamedDraft,privacyReady}=useStudio()
  const sheet=!!recipe.portrait?.settingCard
  // The main studio owns persistent locks. A preset may narrow the draft's
  // randomization, never change the master or silently remove a locked angle.
  const [sheetLocks,setSheetLocks]=useState<Locks>({portrait:true,costume:true,pose:false})
  const [freeLocks,setFreeLocks]=useState<Locks>(noLocks)
  const localLocks=sheet?sheetLocks:freeLocks
  const normalLocks=useMemo(()=>directorLocks(master,localLocks),[master,localLocks])
  const setLocks=sheet?setSheetLocks:setFreeLocks
  const availableSlots=photoSlots.filter(k=>!master[k] && (!sheet || k==='pose'))
  const allLabel=availableSlots.length===3?t('全部随机'):availableSlots.length===0?t('全部已固定'):
    availableSlots.length===2?t('换{first}和{second}',{first:t(slotNames[availableSlots[0]]),second:t(slotNames[availableSlots[1]])}):
      t('只换{slot}',{slot:t(slotNames[availableSlots[0]])})
  const hasSet=!!recipe.portrait && (!!recipe.costume||sheet) && !!recipe.pose
  const unlockMessage=t('请先在合成台解除固定，再更换该参考。')
  const [open,setOpen]=useState(false)
  const [gap,setGap]=useState<{i:number;slot:PhotoSlot;replace?:boolean}|null>(null)
  const [fitting,setFitting]=useState<number|null>(null)
  const [batchEditing,setBatchEditing]=useState(false)
  const [editor,setEditor]=useState<number|null>(null)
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
  const [survey,setSurvey]=useState<string>()
  const [planId,setPlanId]=useState(()=>String(crypto.randomUUID()))
  const progress=queue.shoots?.[planId]
  const rows=useMemo(()=>resumeRows(draftRows,progress),[draftRows,progress])
  type Draft={opts:PhotoSettings;locks:Locks;rows:PhotoRow[];title:string;planId:string}
  const [undo,remember]=useState<(Draft&{previousLights?:number[]})|null>(null)
  const [recentLights,setLights]=useState<number[]>()
  function setUndo(step: (Draft & {relit?: number[]}) | null) {
    remember(step && {...step,previousLights:recentLights})
    setLights(step?.relit)
  }
  const [original,setOriginal]=useState<Draft|null>(null)
  const [title,setTitle]=useState(sheet?'设定卡连拍':'我的写真')
  const [shelf,setShelf]=useState<Series[]>([])
  const [shelfOpen,setShelfOpen]=useState(false)
  const [inspecting,setInspecting]=useState<Series>()
  const [links,setLinks]=useState<DraftOption[]>([])
  const [binding,setBinding]=useState<DraftLink>()
  const chosenDraft=links.find(d=>matchesLink(d.link,binding))
  useEffect(()=>{
    if(!open||!shelfOpen||!privacyReady)return
    let revision=0
    function refresh(){
      const request=++revision
      void draftOptions(safeMode,recipe,customPrompt,config).then(result=>{
        if(request===revision)setLinks(result)
      }).catch(()=>{if(request===revision)setLinks([])})
    }
    refresh()
    window.addEventListener('focus',refresh)
    return ()=>{revision++;window.removeEventListener('focus',refresh);setLinks([])}
  },[open,shelfOpen,safeMode,privacyReady,privacyMarks,recipe,customPrompt,config])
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
  const directorDialog=useRef<HTMLDivElement>(null)
  const settingsPane=useRef<HTMLDivElement>(null)
  const rangeButton=useRef<HTMLButtonElement>(null)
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
  const gridBase=useMemo(()=>resolveTrialBase(recipe,catalog,opts),[recipe,catalog,opts])
  const extraViews=!!gap?.replace&&gap.slot==='pose'||rows.some(r=>r.camera)
  const views=useMemo(()=>extraViews?cameraOptions(catalog,opts.lens,pools.pose,recipe.pose,opts.filters.pose,shortcuts.data.pose,lang):[],
    [extraViews,catalog,opts.lens,pools.pose,recipe.pose,opts.filters.pose,shortcuts.data.pose,lang])
  const cap=useMemo(()=>seriesLimit(recipe,pools,opts,locks),[recipe,pools,opts,locks])
  const provider=config.activeProvider
  const batch=isBatchProvider(provider)
  const modelName=t(PROVIDER_META[provider].models.find(m=>m.value===config.providers[provider].model)?.label||
    config.providers[provider].model||'—')
  const blocked=recipeIsPrivate(recipe,privacyMarks)||safeMode&&recipeHasRestrictedReference(recipe)
  const setup=(patch:Partial<PhotoSettings>,clear=true)=>{
    setGap(null);setEditor(null);setOpts(current=>({...current,...patch}))
    setConfirm(null);setError('')
    if(clear){
      if(rows.length)setUndo({opts,locks,rows,title,planId})
      setRows([]);setTab('all')
    }
  }
  function changeLocks(next:Locks){
    if(photoSlots.some(k=>next[k]!==localLocks[k]))setLocks(next)
  }
  function restoreLocks(settings:PhotoSettings,target:Locks){
    // Grid locks are temporary; don't write them to studio lock preferences.
    if(settings.art.grid){
      if(!grid)setOriginal({opts,locks,rows,title,planId})
      bypass.current=locks!==fixed
      return
    }
    const changed=photoSlots.some(k=>target[k]!==localLocks[k])
    bypass.current=changed||normalLocks!==locks
    if(changed)setLocks(target)
  }
  function restoreUndo(){
    if(!undo)return
    restoreLocks(undo.opts,undo.locks)
    setPlanId(undo.planId);setOpts(undo.opts);setTitle(undo.title);setRows(undo.rows);setTab('all');remember(null);setLights(undo.previousLights);setError('');setConfirm(null);moveToPlan()
  }
  function leaveTrial(index?:number){
    const saved=original
    if(!saved){
      setup({trial:undefined,art:{...opts.art,grid:false},repeat:photoSlots.every(k=>normalLocks[k])})
      return
    }
    const use=index!==undefined
    if(use&&gridError){setError(gridError);return}
    const source=opts.trial
    let back=saved.rows
    let art=saved.opts.art
    if(use&&source){
      const target=saved.rows[source.index]
      if(saved.planId!==source.planId||!target||target.pinned||target.queued||
        takenRounds(queue.shoots?.[source.planId]).has(source.index+1)||
        rowKeys(target).some((key,j)=>key!==source.keys[j])){
        setError('原镜头已更改或入队，不能覆盖。请退出试拍。');return
      }
      const [framing,light]=trialPair(opts.art,index)
      back=editShot(back,source.index,{...target.shot,framing,light})
    }else if(use){
      art=carryTrial(saved.opts.art,opts.art,index)
      // A whole-plan carry replaces only these two shot fields, never a sent shot.
      back=saved.rows.map((row,i)=>{
        if(!row.shot||row.queued||takenRounds(queue.shoots?.[saved.planId]).has(i+1))return row
        const shot={...row.shot}
        delete shot.light;delete shot.framing
        return {...row,shot,decision:undefined}
      })
    }
    restoreLocks(saved.opts,saved.locks)
    setOpts({...saved.opts,art});setRows(back);setTitle(saved.title);setPlanId(saved.planId)
    setUndo(use?saved:null);setTab('all');setConfirm(null);setError('');setGap(null)
    setOriginal(null)
    if(saved.rows.length)moveToPlan()
    if(use)toast.success(t(source?'仅本轮更新景别与灯光，请重新勾选。':'景别和灯光已带回原计划。已入队轮次不变，未自动提交。'))
  }
  function trialRow(i:number){
    const row=rows[i]
    if(grid||!row||row.pinned||row.queued||row.missing?.length||!independentReferences(row.recipe).length)return
    try{
      const art=shotTrialArt(shotArt(opts.art,row.shot),row.seed??opts.seed,opts.groupSeed??opts.seed,row.shot?.take??i)
      const trial={planId,keys:rowKeys(row),index:i,total:rows.length,note:row.note}
      const next:PhotoSettings={...opts,trial,art,rounds:4,copies:1,repeat:true,start:'pool',uniqueActions:false,requirePortrait:false}
      if(!resolveTrialBase(recipe,catalog,next))throw Error('本轮试拍参考已不可用，请重新选取。')
      const shots=buildSeries(row.recipe,pools,next,fixed)
      restoreLocks(next,fixed)
      setOpts(next);setRows(shots);setPlanId(crypto.randomUUID());setUndo(null);setConfirm(null)
      setTitle(t('第 {n} 轮 · 四格试拍',{n:i+1}));setTab('all');setError('');moveToPlan()
    }catch(e){setError(errorText(e))}
  }
  function storyboard(){
    try{
      if(master.pose)throw Error(unlockMessage)
      if(!seedValid(opts.seed))throw Error(seedHint)
      const board=chairStoryboard(recipe,catalog.pose,opts)
      if(rows.length&&!window.confirm(t('将打开一份独立的四镜样板，不会取消已有任务。可撤销，是否继续？')))return
      restoreLocks(board.settings,{portrait:true,costume:true,pose:false})
      if(rows.length)setUndo({opts,locks,rows,title,planId})
      setOpts(board.settings);setRows(board.rows);setTitle(t('灰棚一把椅'));setPlanId(crypto.randomUUID())
      setTab('all');setError('');setConfirm(null);moveToPlan()
    }catch(e){setError(errorText(e))}
  }
  function changeShot(i:number,edit:Shot|-1|1){
    try{
      const changed=typeof edit==='number'?moveShot(rows,i,edit,opts):editShot(rows,i,edit)
      setUndo({opts,locks,rows,title,planId});setRows(changed);setEditor(null);setConfirm(null);setError('');setTab('all')
    }catch(e){setEditor(null);setError(errorText(e))}
  }
  function toggleGrid(){
    const art=trialArt(opts.art)
    const issue=trialIssue(art)
    if(issue){setError(issue);return}
    if(!independentReferences(recipe).length){setError('请先选好一套参考，再开始四格试拍。');return}
    restoreLocks({...opts,art},fixed)
    setup({trial:undefined,art,rounds:4,copies:1,repeat:true,start:'pool',uniqueActions:false,requirePortrait:false,groupSeed:undefined})
    setTitle('四格试拍');setPlanId(crypto.randomUUID());setUndo(null)
  }
  function preset(kind:Preset){
    if ((kind==='pose' && master.pose) || (kind==='costume' && master.costume) ||
        (kind==='all' && !availableSlots.length)) { setError(unlockMessage);return }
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
    else if(hasSet && kind==='person')next.start='current'
    if(sheet){
      if(kind==='pose')next.rounds=4
      next.lens.angle='*'
      if(kind==='pose'&&!recipe.pose)next.start='pool'
    }
    const desired=kind==='all'?noLocks:still?fixed:{portrait:true,pose:kind==='costume',costume:kind==='pose'}
    next.repeat=photoSlots.every(k=>desired[k]||master[k])
    changeLocks(desired)
    setTitle(sheet&&kind==='pose'?'设定卡连拍':kind==='all'?allLabel:presets[kind])
    setup({...next,trial:undefined,uniqueActions:false})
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
    setUndo(null);setOriginal(null)
    if(grid)setOpts(prev=>({...prev,trial:undefined,art:{...prev.art,grid:false},repeat:photoSlots.every(k=>normalLocks[k])}))
  })
  useEffect(()=>{
    const old=snapshot.current
    snapshot.current={recipe,config,customPrompt,locks,safeMode}
    if(old.recipe!==recipe||old.config!==config||old.safeMode!==safeMode||old.customPrompt!==customPrompt){
      resetTrial();setBinding(undefined);setInspecting(undefined)
    }
    if(old.locks!==locks&&!bypass.current)setOpts(prev=>({...prev,repeat:photoSlots.every(k=>locks[k]),uniqueActions:locks.pose?false:prev.uniqueActions}))
    if(old.recipe!==recipe||old.config!==config||old.customPrompt!==customPrompt||old.safeMode!==safeMode||old.locks!==locks&&!bypass.current){
      setEditor(null);setFitting(null);setBatchEditing(false);setGap(null);setRows([]);setConfirm(null)
    }
    bypass.current=false
  },[recipe,config,customPrompt,locks,safeMode])
  const index=useMemo(()=>open&&rows.length>0?indexPools(pools):null,[pools,open,rows.length])
  const viewIndex=useMemo(()=>index&&extraViews?indexPools({...pools,pose:views}):null,[index,extraViews,pools,views])
  const stale=!gridBase||!!index&&rows.some((r,i)=>changedFixedSlot(recipe,r.recipe,master)||staleInput(r.recipe,gridBase,locks,r.camera&&viewIndex?viewIndex:index,opts.repeat||opts.start==='current'&&i===0,r.missing)||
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
    const style=shotArt(opts.art,r.shot)
    const art=r.note.trim()?{...style,notes:[style.notes,r.note.trim()].filter(Boolean).join('\n')}:style
    const directed=directArt(art,r.recipe,config,opts.rebuild?null:customPrompt,r.shot?.take??i,rows.length,r.seed??opts.seed,opts.groupSeed??opts.seed,r.decision,{...(opts.trial??{index:i,total:rows.length}),ownLight:!!r.shot?.light})
    const prompt=directed.prompt
    const prepared=renderReferencePrompt(config,r.recipe,prompt)
    const run=batch?generationPreflight(config,r.recipe,prompt,1,undefined,{requireKey:false}):undefined
    const warnings=[...directed.warnings]
    if(r.shot?.light&&!r.selected)warnings.push(t('灯光已调整，请检查后重新勾选。'))
    if(!opts.rebuild && customPrompt && lineKey(r.recipe)!==lineKey(recipe))warnings.push('已沿用手写词，请复核写死的服装、图号与动作。')
    if(r.recipe.characterAngles?.views.length && provider!=='comfyui')warnings.push('当前常规渠道不会额外发送角色卡多角图。')
    return {...r,review:directed.review,manualHair:directed.manualHair,prompt,preview:prepared.text,info:directed.description,warnings,issue:run?.issue,refs,i}
  }),[open,blocked,stale,rows,opts.trial,opts.art,opts.seed,opts.groupSeed,opts.rebuild,config,customPrompt,batch,provider,recipe])
  const chosen=rendered.filter(r=>r.selected&&!r.queued&&!r.missing?.length)
  const pending=rendered.filter(r=>!r.queued&&!r.missing?.length)
  const relit=recentLights?pending.filter(r=>recentLights.includes(r.i+1)):[]
  const gaps=rendered.filter(r=>r.missing?.length)
  const substitutes=gap?(!gap.replace&&opts.filters[gap.slot].scope==='chosen'?items[gap.slot]:pools[gap.slot]):[]
  const linked=shelf.some(card=>(card.planId??card.id)===planId)
  const keepForLater=chosen.length>0&&chosen.length<pending.length&&!linked
  const stats=progress?shootStatus(progress,queue.batches):undefined
  const signature=useMemo(()=>shootSignature(config,opts,customPrompt,rows),[config,opts,customPrompt,rows])
  const base=useMemo(()=>baseKey(recipe),[recipe])
  const style=useMemo(()=>localIdentity(JSON.stringify([config.activeProvider,config.providers[config.activeProvider].model,
    config.stylePreset,config.hair,config.styleCardNote,config.sendStitchedSheet])),[config])
  const checkpoint=useShotRecovery({open,base,style,rows,locks,opts,planId,available:privacyReady&&!blocked&&!stale,manual:!!customPrompt&&!opts.rebuild,ready:()=>{
    const old=snapshot.current
    return privacyReady&&!blocked&&!stale&&old.recipe===recipe&&old.config===config&&old.safeMode===safeMode&&
      old.customPrompt===customPrompt&&(old.locks===locks||bypass.current)
  }})
  function resumeLast(point:Checkpoint){
    try{
      const card=recoverCard(point,recipe,catalog,safeMode,style)
      if(localStorage.getItem(recoveryKey)!==checkpoint.raw)throw Error(t('恢复点已变化，请重新打开写真导演。'))
      if(customPrompt&&!card.settings.rebuild)for(const row of card.rows)row.selected=false
      if(restore(card,false)){
        if(point.omitted||!sameStyle(point,style)||customPrompt&&!card.settings.rebuild)
          toast.info(t('请检查当前合成设置和手写词，再勾选要生成的镜头。'))
        if(point.filtered)toast.info(t('筛选文字未保存，重抽范围缩小到上次入选的素材。'))
      }
    }catch(e){setError(errorText(e))}
  }
  const changes=progress?continuationChanges(progress,signature):''
  const maxNew=opts.serial ? newSubmissionLimit(permit) : undefined
  const review=directorReview(rendered,recentLights,opts.copies,maxNew,confirm==='hold')
  const {sending,total}=review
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
      if(!gridBase)throw Error('试拍参考已不可用，请退出后重新选择。')
      if(opts.repeat&&!independentReferences(gridBase).length)throw Error('当前配方没有参考图，请先选图。')
      const keepSeries=changeSeed&&rows.some(r=>r.pinned||r.queued)
      const next={...opts,seed:changeSeed?seedNumber():opts.seed,groupSeed:keepSeries?opts.groupSeed??opts.seed:undefined}
      const planned=buildSeries(gridBase,pools,next,locks)
      if(!changeSeed && rows.some((r,i)=>r.queued||r.pinned||!r.selected||r.note.trim()||r.shot||r.decision||lineKey(r.recipe)!==lineKey(planned[i].recipe))
        &&!window.confirm('重新排表会重置勾选、手动调整和逐轮补充，不会取消已提交的任务。继续吗？'))return
      if(changeSeed){
        const keep=rows.map((r,i)=>r.pinned||r.queued?i:-1).filter(i=>i>=0)
        const key=(r:PhotoRow)=>opts.uniqueActions?actionKey(r.recipe.pose):combinationKey(r.recipe)
        const seen=new Set(keep.map(i=>key(rows[i])))
        const spare=planned.filter(r=>!seen.has(key(r)))
        for(const [i,r] of rows.entries()){
          if(keep.includes(i))planned[i]={...r,seed:r.seed??opts.seed}
          else {const replacement=spare.shift();if(!replacement)throw Error('保留项占用了全部可用组合');planned[i]={...replacement,shot:r.shot,selected:r.selected,note:r.note}}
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
      setUndo({opts,locks,rows,title,planId});setRows(next.rows.map((r,j)=>r===rows[j]?r:{...r,decision:undefined,...(k==='pose'?{camera:!pools.pose.some(p=>p?.id===r.recipe.pose?.id)?true:undefined}:{})}));setError('');setConfirm(null)
    }catch(e){setError(errorText(e))}
  }
  async function run(fn:()=>Promise<void>){
    if(inFlight.current)return
    inFlight.current=true
    setBusy(true);setError('')
    try{await fn()}catch(e){setError(errorText(e))}finally{inFlight.current=false;setBusy(false);setConfirm(null)}
  }
  async function saveCurrent(name:string){
    const before=snapshot.current
    if(binding){
      if(!chosenDraft?.sameBase)throw Error(t('关联草稿已更改、移除或受限。原系列卡仍可查看。'))
      await resolveLink(binding,safeMode,baseKey(recipe))
      if(before!==snapshot.current)throw Error('合成参数已变，请重新选择。')
    }
    return saveSeries(name,recipe,opts,locks,rows,planId,binding)
  }
  function restoreBound(card:Series){
    void run(async()=>{
      const before=snapshot.current
      const selected=currentSeries(await readSeries(),card)
      if(!selected.draft)return
      const draft=await resolveLink(selected.draft,safeMode,selected.base)
      if(before!==snapshot.current)throw Error('合成参数已变，请重新选择。')
      await restoreNamedDraft(draft)
      setInspecting(undefined)
      toast.success(t('已恢复关联草稿。请选择载入计划。'))
    }).finally(()=>setInspecting(undefined))
  }
  function borrowShots(card:Series){
    void run(async()=>{
      const before=snapshot.current
      const original=currentSeries(await readSeries(),card)
      if(snapshot.current!==before||blocked||!privacyReady||a.isPending||a.isError)throw Error(t('当前参考已变化，请重新选择。'))
      const fresh=reuseShots(original,recipe,catalog.pose,t('沿用镜头 · 新计划'))
      if(rows.length&&!window.confirm(t('新建计划会替换当前排表，可撤销。原系列卡和任务不会变。继续吗？')))return
      if(restore(fresh,false))toast.success(t('已沿用镜头。请检查本次的参考和灯光，再勾选要拍的镜头。'))
    })
  }
  function loadCard(card:Series,settingsOnly:boolean){
    void run(async()=>{
      shelfVersion.current++
      const before=snapshot.current
      const latest=await readSeries()
      setShelf(latest)
      if(snapshot.current!==before)throw Error('合成参数已变，请重新选择。')
      const point=checkpoint.point
      if(!settingsOnly&&point&&differentShots(point,card).length&&point.card.date>card.date&&
        !window.confirm(t('本机有更新的镜头调整。载入旧卡会替换恢复点。要继续载入旧卡吗？')))return
      restore(currentSeries(latest,card),settingsOnly)
    })
  }
  function deleteCard(card:Series){
    if(!window.confirm(t('删除系列卡「{name}」（{summary}，{time}）？已入队的任务不受影响。',{name:card.name,summary:card.rows.length?t('{n} 轮',{n:card.rows.length}):t('仅设置'),time:new Date(card.date).toLocaleString()})))return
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
      if(!settingsOnly && photoSlots.some(k=>master[k]&&!card.locks[k]))throw Error(unlockMessage)
      const opts={...defaults(poseDepthMode),trial:undefined,...card.settings,art:normalizeArt(card.settings.art)}
      if(settingsOnly){
        if(master.pose)opts.uniqueActions=false
        if(photoSlots.every(k=>master[k]||card.locks[k]))opts.repeat=true
      }
      const pools=buildPools(recipe,available(catalog,opts.lens),opts.filters,card.locks,shortcuts.data)
      const trialBase=resolveTrialBase(recipe,catalog,opts)
      if(!trialBase)throw Error('本轮试拍参考已不可用，请重新选取。')
      const restored=settingsOnly?[]:resolveSeries(card,recipe,pools.pools,{allowGaps:true,trialBase,
        views:cameraOptions(catalog,opts.lens,pools.pools.pose,recipe.pose,opts.filters.pose,shortcuts.data.pose,lang)})
      if(restored.some(r=>changedFixedSlot(recipe,r.recipe,master)))throw Error(unlockMessage)
      restoreLocks(opts,card.locks)
      setup(opts);setBinding(undefined);setPlanId(settingsOnly?crypto.randomUUID():card.planId??card.id);setTitle(card.name);setRows(restored)
      setTab('all')
      if(restored.length)moveToPlan()
      return true
    }catch(e){setError(errorText(e))}
  }
  async function full(input:RecipeState){
    const costume=input.costume
    return costume?.source==='fan'?{...input,costume:selectCostumeView(await fanFullCostume(costume))}:input
  }
  async function submit(hold:boolean){
    if(gridError||(!hold && maxNew===null)||invalidCost||!chosen.length||disabled||stale||!batch||blocked||!queue.ready||!hold&&queue.submissionPaused)throw Error('计划或渠道状态已改变，请重新检查')
    const prepared=await prepareRows(chosen,hold,opts.copies)
    if(snapshot.current.recipe!==recipe||snapshot.current.config!==config||snapshot.current.safeMode!==safeMode||snapshot.current.locks!==locks||snapshot.current.customPrompt!==customPrompt)throw Error('合成参数已变，未提交。')
    if(keepForLater) {
      // The queue owns claims; a partial run may need a separate, URL-free plan.
      const latest=await readSeries()
      if(!latest.some(s=>(s.planId??s.id)===planId)) {
        shelfVersion.current++
        setShelf(await saveCurrent((title.trim()||'写真')+' · 续拍'))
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
  async function prepareRows(selection:{recipe:RecipeState;i:number;manualHair?:boolean;prompt:string}[],hold:boolean,copies:number){
    const prepared=[]
    const decoded=new Set<string>()
    const marks=await readPrivacyMarks()
    for(const row of selection){
      if(changedFixedSlot(recipe,row.recipe,master))throw Error(unlockMessage)
      const item=await full(row.recipe)
      if(recipeIsPrivate(item,marks)||safeMode&&recipeHasRestrictedReference(item))throw Error('受限素材，未提交。')
      if(item.pose&&!validDepthPath(item.pose))throw Error('第 '+(row.i+1)+' 轮：深度图不可用，请换一个机位或素材。')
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
      for(let j=0;j<copies;j++){
        const label='第 '+(row.i+1)+' 轮'+(copies>1?' · '+(j+1)+'/'+copies:'')+' · '+photoSlots.map(k=>photoTitle(item[k])).join(' / ')
        prepared.push({recipe:item,prompt:row.prompt,label,manualHair:'manualHair' in row&&row.manualHair,exposure:{round:row.i+1,copy:j+1}})
      }
    }
    return prepared
  }
  async function submitFitting(id:string,trial:ReturnType<typeof fittingRows>,serial:boolean,hold:boolean){
    const before=snapshot.current
    if(fitting===null||!batch||!queue.ready||(!hold&&queue.submissionPaused)||stale||blocked||disabled||!canTryClothes(rows[fitting],fitting,opts,locks))
      throw Error(t('原镜头或服装已变化，未替换。'))
    const prepared=await prepareRows(trial.map((r,i)=>({...r,i})),hold,1)
    if(before!==snapshot.current||!display.current?.isConnected)throw Error(t('合成参数已变，未提交。'))
    const signature=shootSignature(config,{...opts,copies:1,serial},customPrompt,trial)
    const shoot={planId:id,signature,copies:1,rounds:trial.length,revision:0}
    const saved=await queue.drive({director:{shoot,title:t('一镜试衣 · 第 {n} 轮',{n:fitting+1}),rows:prepared,hold,serial}})
    if(!saved)throw Error(t('计划未写入，检查队列与存储空间。'))
    toast.success(hold?t('已保存待提交，请在批次区确认'):t('已加入生成队列'))
  }
  const allFixed=photoSlots.every(k=>locks[k])
  const loadingPools=(!locks.portrait&&p.isPending)||(!locks.pose&&a.isPending)||(!locks.costume&&c.isPending)
  const maxRounds=allFixed?100:Math.min(100,cap)
  const invalidRounds=!!grid&&opts.rounds!==4||!Number.isInteger(opts.rounds)||opts.rounds<1||opts.rounds>100
  const overLimit=!invalidRounds&&!loadingPools&&maxRounds>0&&opts.rounds>maxRounds
  const invalidSeed=!seedValid(opts.seed)
  // Diagnose the first actionable blocker before the user clicks. Never loosen filters silently.
  const needsPortrait=opts.requirePortrait&&locks.portrait&&!recipe.portrait
  const needsRef=opts.repeat&&!!gridBase&&!independentReferences(gridBase).length
  const needPool=!opts.repeat&&opts.start==='current'&&photoSlots.some(k=>!locks[k]&&!recipe[k])
  const problemSlot=!opts.repeat&&!loadingPools&&!needPool
    ? missing[0]??(maxRounds===0?photoSlots.find(k=>!locks[k]&&!pools[k].length):undefined) : undefined
  const customPoseConflict=problemSlot==='pose'&&opts.lens.full&&opts.filters.pose.scope==='custom'
  const noMatch=!loadingPools&&!opts.repeat&&maxRounds===0
  const blocker=needsPortrait?t('先选一张人像'):needsRef?t('请先选择参考图'):
    needPool?t('当前参考不齐，不能作为第一轮'):problemSlot?
      t(missing.includes(problemSlot)?'{slot}清单有不可用的素材':'{slot}没有可用候选',{slot:t(slotNames[problemSlot])}):
    noMatch?t('当前组合已被排除'):''
  const cannotPreview=busy||loadingPools||invalidRounds||invalidSeed||overLimit||!!gridError||!!blocker
  const previewHint=loadingPools?t('正在读取图库…'):invalidRounds?t('请检查轮数。'):blocker||(
    overLimit?t('最多可拍 {n} 轮',{n:maxRounds}):invalidSeed?t('请检查排表种子。'):t('{n} 轮 · 预览不计费',{n:opts.rounds}))
  function editRounds(rounds:number){
    if(!grid&&rounds!==opts.rounds)setup({rounds})
  }
  const displayRows=rendered.filter(r=>tab==='all'||(tab==='checked'?r.selected:r.issue||r.warnings.length))
  const alerts=rendered.filter(r=>r.warnings.length||r.issue).length
  const hiddenCount=chosen.filter(row=>!displayRows.includes(row)).length
  function locateRound(n:number,slot?:number) {
    setTab('all');setGap(null)
    requestAnimationFrame(()=>{
      const target=display.current?.querySelector<HTMLElement>('[data-photo-round="'+n+'"]')
      if(target&&slot!==undefined&&focusReferenceSlot(target,slot))return
      target?.scrollIntoView({block:'center'});target?.focus({preventScroll:true})
    })
  }
  function selectRows(mode:'all'|'none'|'review'|'clearReview'|'trial'|'relit'){
    const ids=new Set((mode==='relit'?relit:pending.slice(0,4)).map(r=>r.i))
    setRows(rows.map((r,i)=>{
      const review=!!(rendered[i].warnings.length||rendered[i].issue)
      const selected=(mode==='trial'||mode==='relit')?ids.has(i):mode==='review'?review:mode==='clearReview'?r.selected&&!review:mode==='all'
      return {...r,selected:!r.queued&&!r.missing?.length&&selected}
    }))
    setConfirm(null);setError('')
    setTab(mode==='review'||mode==='trial'?'checked':'all')
    moveToPlan()
  }
  function openDirector(){
    if(!rows.length&&!grid&&title==='我的写真'&&opts.mode!=='ordered'){
      setOpts(cur=>({...cur,start:hasSet?'current':'pool'}))
    }
    setOpen(true)
  }
  const launch=(kind:'send'|'hold')=>{
    if(gridError||!total||invalidCost||kind==='send'&&maxNew===null)return
    if(chosen.some(r=>r.issue)){setError('选中的搭配未通过检查，请先查看待复核项');setTab('alerts');moveToPlan();return}
    setError('');setConfirm(kind)
    requestAnimationFrame(()=>directorDialog.current?.querySelector<HTMLElement>('[data-review-back]')?.focus({preventScroll:true}))
  }
  const tally=<ReferenceTally review={review} jump={n=>{setConfirm(null);locateRound(n)}} />
  const checkLights=<LightMismatch review={review} disabled={busy} select={()=>selectRows('relit')} />
  return <>
    <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-teal-700/20 bg-linear-to-r from-teal-600/10 to-emerald-400/5 p-3">
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-teal-800 text-white"><Camera className="size-5"/></div>
      <div className="min-w-32 flex-1"><b className="text-sm">{t('写真导演')}</b>
        <p className="text-xs text-muted-foreground">{rows.length?t('{n} 轮计划 · 已入队 {m} 轮',{n:rows.length,m:rows.filter(r=>r.queued).length}):t('锁定参考 · 自由换样 · 系列拍摄')}</p></div>
      <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:grow">
      <Button size="sm" variant="outline" onClick={()=>preset(sheet?'pose':'person')} disabled={blocked||busy}>{sheet?t('设定卡连拍'):t('固定人像，随机搭配')}</Button>
      <Button size="sm" className="bg-teal-800 text-white hover:bg-teal-700" aria-label={t('写真导演')} onClick={openDirector} disabled={blocked||busy}>
        {rows.length?t('继续计划'):t('写真导演')}<ChevronRight/></Button>
      </div>
    </div>
    {fitting!==null&&open&&!busy&&!stale&&!blocked&&canTryClothes(rows[fitting],fitting,opts,locks)&&
      <WardrobeTrial context={{base:recipe,index:fitting,rows,opts,locks,planId,config,custom:customPrompt,pool:pools.costume}}
        disabled={disabled||!queue.ready||queue.enqueueing} cost={cost} submit={submitFitting} close={()=>setFitting(null)}
        apply={next=>{
          if(next!==rows){setUndo({opts,locks,rows,title,planId});setRows(next);setTab('all');setError('')}
          setFitting(null)
        }}/>}
    {batchEditing&&open&&!busy&&!confirm&&!stale&&!blocked&&!!rows.length&&
      <BatchLightDialog rows={rows} opts={opts} close={()=>setBatchEditing(false)} apply={(next,relit)=>{
        setUndo({opts,locks,rows,title,planId,relit});setRows(next);setTab('all');setBatchEditing(false);setError('');moveToPlan()
      }}/>}
    {editor!==null&&open&&!stale&&!blocked&&rows[editor]&&!rows[editor].queued&&
      <ShotEditor row={rows[editor]} round={editor+1} art={opts.art} close={()=>setEditor(null)} save={shot=>changeShot(editor,shot)}/>}
    {gap&&open&&!stale&&!blocked&&rows[gap.i]&&!rows[gap.i].queued&&<SeriesGapPicker
      current={gap.replace?rows[gap.i].recipe[gap.slot]:undefined} views={views} slot={gap.slot} round={gap.i+1} items={substitutes} onClose={()=>setGap(null)}
      onLocate={locateRound}
      onSelect={entry=>{
        try{
          const next=gap.replace?replaceSeriesCell(rows,gap.i,gap.slot,entry,substitutes,opts,recipe,locks,views)
            :fillSeriesGap(rows,gap.i,gap.slot,entry,substitutes,opts,recipe)
          setUndo({rows,opts,locks,title,planId})
          setRows(next.rows);setOpts(next.settings);setConfirm(null);setTab('all');setError('')
          toast.success(t('已替换本轮参考，未提交。要保留调整，请另存系列卡。'))
        }catch(e){return {message:errorText(e),round:e instanceof OccupiedRound?e.round:undefined}}
      }}/>}
    <Dialog open={open} onOpenChange={next=>{if(!busy){setFitting(null);setBatchEditing(false);setGap(null);setEditor(null);setPicker(null);setConfirm(null);setSurvey(undefined);setInspecting(undefined);setShelfOpen(false);setBinding(undefined);setOpen(next)}}}>
      <DialogContent ref={directorDialog} onEscapeKeyDown={event=>{
        // A newly opened child dialog can own focus before Radix attaches its Escape listener.
        if(directorDialog.current?.getAttribute('aria-hidden')==='true')event.preventDefault()
      }} className="flex h-[94dvh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[min(96vw,92rem)]">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-3 pr-14 md:gap-3 md:px-5 md:pr-14">
          <div className="mr-auto"><DialogTitle className="flex items-center gap-2"><Camera className="size-5 text-teal-600"/>{t('写真导演')}</DialogTitle>
            <DialogDescription className="sr-only md:not-sr-only md:mt-1 md:text-xs">{t('选拍法和轮数，先预览，再勾选生成。')}</DialogDescription></div>
          {undo&&!busy&&!confirm&&<Button size="sm" variant="outline" onClick={restoreUndo}>{t('撤销调整')}</Button>}
          <span className="hidden max-w-full truncate rounded-full bg-muted px-3 py-1 text-xs md:inline md:max-w-xs"
            title={config.providers[provider].model}>{t(PROVIDER_META[provider].name)} · {modelName}</span>
        </div>
        {!grid&&checkpoint.error&&<div role="alert" className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/50 bg-amber-500/10 px-4 py-1.5 text-xs">
          <span>{t(checkpoint.error)}</span>
          {checkpoint.retry&&<Button type="button" size="sm" variant="outline" onClick={checkpoint.retry}>{t('重试保存')}</Button>}
        </div>}
        {rows.length>0&&!confirm&&!busy&&<nav aria-label={t('写真导航')} className="flex shrink-0 gap-2 border-b px-4 py-1.5 md:hidden">
          <Button size="sm" className="flex-1" variant="ghost" onClick={()=>settingsPane.current?.scrollIntoView({block:'start'})}>{t('调整设置')}</Button>
          <Button size="sm" className="flex-1 text-teal-800 dark:text-teal-300" variant="secondary" onClick={()=>{setTab('all');moveToPlan()}}>{t('查看计划 · {n} 轮',{n:rows.length})}</Button>
        </nav>}
        <div className={cn('grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(320px,370px)_minmax(0,1fr)] md:overflow-hidden',busy&&'pointer-events-none opacity-60')} inert={busy||!!confirm}>
          <div ref={settingsPane} className="space-y-4 p-4 md:overflow-y-auto md:border-r">
            {!grid&&<ShotRecovery checkpoint={checkpoint} base={base} shelf={shelf} safe={safeMode} empty={!rows.length}
              canLoad={privacyReady&&queue.ready&&!blocked&&!busy&&!p.isPending&&!a.isPending&&!c.isPending} resume={resumeLast}/>}
            <div className="flex flex-wrap gap-1.5">{!grid&&(Object.keys(presets) as Preset[]).filter(k=>!sheet||['repeat','scene','pose'].includes(k)).map(k=><Button key={k} size="sm" variant={title===(sheet&&k==='pose'?'设定卡连拍':presets[k])?'default':'outline'} className="px-2 text-xs" disabled={k==='spring'&&(c.isPending||a.isPending)||k==='pose'&&master.pose||k==='costume'&&master.costume||k==='all'&&!availableSlots.length} onClick={()=>preset(k)}>{sheet&&k==='pose'?t('设定卡连拍'):k==='all'?allLabel:t(presets[k])}</Button>)}
              {!grid&&<Button size="sm" variant="outline" className="border-teal-700/50 px-2 text-xs" disabled={a.isPending||master.pose} onClick={storyboard}>{t('四镜样板 · 灰棚一把椅')}</Button>}
              {!grid&&<Button size="sm" variant="outline" className="border-teal-700/50 px-2 text-xs" onClick={toggleGrid}>{t('四格试拍')}</Button>}</div>
            {grid&&<TrialSetup art={opts.art} locked={rows.some(r=>r.queued)} exit={()=>leaveTrial()} change={art=>setup({art},false)}/>}
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{t('拍几轮？')}</h3>
              <div className="flex flex-wrap items-center gap-1">
                {[1,4,8,12,20].map(n=><Button disabled={grid} key={n} variant={opts.rounds===n?'default':'outline'} size="sm" className="min-w-8 px-2" aria-pressed={opts.rounds===n} onClick={()=>editRounds(n)}>{n}</Button>)}
                <Input className="h-8 min-w-16 flex-1 px-2 text-xs tabular-nums" type="number" aria-label={t('计划轮数')} disabled={grid} value={Number.isFinite(opts.rounds)?opts.rounds:''} min={1} max={100} aria-invalid={invalidRounds||overLimit} onChange={e=>editRounds(e.currentTarget.valueAsNumber)}/><span className="hidden md:inline">{t('轮')}</span>
              </div>
              {invalidRounds&&<p role="alert" className="text-xs text-destructive">{t('轮数需为 1–100 的整数')}</p>}
              {overLimit&&<div className="flex flex-wrap items-center gap-2 text-xs">
                <span role="alert" className="text-destructive">{t('候选不足，请减少轮数或扩大范围。')}</span>
                <Button size="sm" variant="outline" onClick={()=>editRounds(maxRounds)}>{t('改为 {n} 轮',{n:maxRounds})}</Button>
              </div>}
            </section>
            {!grid&&!allFixed&&<label className="flex flex-wrap items-center gap-2 text-xs font-semibold">{t('首轮')}
              <select aria-label={t('第一轮')} className={cn(field,'w-auto min-w-0 flex-1')} value={opts.start}
                onChange={e=>setup({start:e.target.value as PhotoSettings['start']})}>
                <option value="current" disabled={photoSlots.some(k=>!locks[k]&&!recipe[k])}>{t('当前搭配')}</option>
                <option value="pool">{t('从候选开始')}</option>
                <option value="new">{t('只要新搭配 · 排除当前组合')}</option>
              </select>
            </label>}
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xs font-semibold tracking-wide text-muted-foreground">{t('参考与随机范围')}</h3>
                <ReferenceGalleryPicker disabled={busy} openSlot={picker} onOpenSlot={setPicker}/></div>
              {sheet&&<div className="flex items-center gap-2 rounded-lg bg-teal-700/10 p-2 text-xs"><Mini item={recipe.portrait} className="size-12 shrink-0 rounded-md"/><div><b>{t('固定角色设定卡')}</b><p>{t('图 1 使用同一张设定卡，图 2 使用本轮姿势。不另加服装或拼图。')}</p></div></div>}
              {grid&&<p className="text-xs text-muted-foreground">{opts.trial?t('取自第 {n} 轮，带回只改该轮的景别、灯光。',{n:opts.trial.index+1}):t('试拍固定当前参考。要更换参考范围，请先退出四格。')}</p>}
              {!grid&&photoSlots.filter(k=>!sheet||k==='pose').map(k=><PhotoRange key={k} slot={k} master={master[k]} rangeButton={problemSlot===k?rangeButton:undefined} base={recipe[k]} locked={locks[k]} items={items[k]}
                stars={shortcuts.data[k]} choices={pools[k]} filter={opts.filters[k]} change={(locked,filter)=>{
                  if(master[k]){setError(unlockMessage);return}
                  const local={...localLocks,[k]:locked}
                  const next=directorLocks(master,local)
                  changeLocks(local)
                  const ordered=sheet&&!locked&&k==='pose'&&filter.scope==='chosen'&&filter.chosen.length>0
                  setup({filters:{...opts.filters,[k]:filter},repeat:photoSlots.every(s=>next[s]),uniqueActions:next.pose?false:opts.uniqueActions,
                    ...(ordered?{start:'pool' as const,mode:'ordered' as const,rounds:Math.min(filter.chosen.length,100)}:{})})
                }}/>)}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label><input type="checkbox" disabled={locks.pose} checked={opts.lens.full} onChange={e=>setup({lens:{...opts.lens,full:e.target.checked}})}/> {t('全身单人')}</label>
                <label><input type="checkbox" disabled={locks.costume} checked={opts.lens.real} onChange={e=>setup({lens:{...opts.lens,real:e.target.checked}})}/> {t('写实穿搭')}</label>
                <label><input type="checkbox" disabled={locks.pose} checked={locks.pose?!!recipe.pose?.useDepth:opts.lens.depth} onChange={e=>setup({lens:{...opts.lens,depth:e.target.checked}})}/> {t('深度图')}</label>
                <select className={cn(field,'w-auto flex-1')} aria-label={t('姿势参考角度')} disabled={locks.pose} value={opts.lens.angle} onChange={e=>setup({lens:{...opts.lens,angle:e.target.value}})}>
                  {['正面','斜侧','侧面','俯视','仰视','*'].map(x=><option key={x} value={x}>{x==='*'?t('全部机位'):t(x)}</option>)}
                </select>
              </div>
              {!locks.pose&&opts.lens.full&&opts.filters.pose.scope==='custom'&&<div className="flex flex-wrap items-center gap-1.5 text-xs" role="status">
                <span>{t('自定义姿势没有内置的全身分类。')}</span>
                <Button size="sm" variant="outline" onClick={()=>setup({lens:{...opts.lens,full:false}})}>{t('关闭全身筛选')}</Button>
              </div>}
              {photoSlots.some(k=>master[k])&&<p className="text-xs text-emerald-700 dark:text-emerald-300">{unlockMessage}</p>}
              <p className="text-[11px] text-muted-foreground">{t('筛选只改变未固定的候选。固定人像会保留同一张参考，不保证成片五官完全一致。')}</p>
            </section>
            {customPrompt!==null&&<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!opts.rebuild} onChange={e=>setup({rebuild:e.target.checked},false)}/> {t('逐轮重建提示词，不沿用手写词')}</label>}
            <PhotoArtPanel value={opts.art} onChange={art=>{
              if(grid){
                if(art.series){setError('系列一致会固定灯光。请先退出四格试拍。');return}
                art={...art,grid:true,choices:{...art.choices,light:opts.art.choices.light,framing:opts.art.choices.framing}}
              }
              setup({art},false)
            }}/>
            {gridError&&<p role="alert" className="text-xs text-destructive">{t(gridError)}</p>}
            <section className="space-y-2.5">
              <details className="space-y-2.5 rounded-xl border px-3 py-2.5">
              <summary aria-label={t('排表规则')} className="cursor-pointer text-xs font-semibold">{t('排表规则')}<span className="ml-2 font-normal text-muted-foreground">{allFixed?t('同组多轮'):t(methods[opts.mode])}{opts.uniqueActions&&' · '+t('按动作去重')}{opts.lens.depth&&!locks.pose&&' · '+t('深度图')}</span></summary>
              {allFixed?<p className="rounded-xl bg-muted px-3 py-2 text-xs">{t('同组多轮 · 参考不动，可随机表情、灯光，或按动作脚本逐轮变化。')}</p>:
                <><select aria-label={t('去重方式')} className={field} value={opts.mode} onChange={e=>setup({mode:e.target.value as Strategy})}>
                  {Object.entries(methods).map(([id,label])=><option value={id} key={id}>{t(label)}</option>)}</select>
                {!locks.pose&&<label className="flex items-start gap-2 rounded-xl bg-muted px-3 py-2 text-xs">
                  <input type="checkbox" className="mt-0.5 accent-teal-700" aria-label={t('按动作去重')} checked={!!opts.uniqueActions} onChange={e=>setup({uniqueActions:e.target.checked})}/>
                  <span><b>{t('按动作去重')}</b><span className="mt-1 block text-muted-foreground">{t('同一动作只抽一个机位。按编号或 3D 场景分组，普通上传按图片区分。')}</span></span>
                </label>}</>}
              <div className="flex items-center gap-2 text-xs">{t('排表种子')}<Input className="h-8 w-24 flex-1 text-xs" aria-label={t('排表种子')} type="number" min={0} max={4294967295} aria-invalid={invalidSeed} value={Number.isFinite(opts.seed)?opts.seed:''} onChange={e=>{
                  const seed=e.currentTarget.valueAsNumber
                  if(seed!==opts.seed)setup({seed})
                }}/>
                <Button size="sm" variant="outline" aria-label={t('换排表种子')} onClick={()=>setup({seed:seedNumber()})}><Dices/></Button></div>
              {invalidSeed&&<p role="alert" className="text-xs text-destructive">{seedHint}</p>}
              {!allFixed&&!loadingPools&&<p className="text-xs text-muted-foreground">{t('当前最多 {n} 轮 · 种子只复现排表，不控制模型出图。',{n:maxRounds.toLocaleString()})}</p>}
              </details>
              {rows.length>0&&<Button className="w-full" variant="outline" onClick={()=>plan()} disabled={cannotPreview}>{t('预览计划')}</Button>}
              {(p.isError||a.isError||c.isError)&&<p className="text-xs text-destructive">{t('部分图库加载失败，请在设置中检查图库目录。')}</p>}
            </section>
            <details className="border-t pt-3 text-xs" onToggle={e=>setShelfOpen(e.currentTarget.open)}>
              <summary className="cursor-pointer font-semibold">{t('系列卡 · 保存与复用（{n}）',{n:shelf.length})}</summary>
              <p className="my-2 text-muted-foreground">{t('本机保存筛选、创意参数和搭配编号。原人像与手写提示词请另存命名草稿。载入不生成。')}</p>
              <label className="mb-2 grid gap-1">{t('关联草稿')}
                <select className="w-full min-w-0 rounded-lg border bg-background p-1.5" aria-label={t('关联草稿')} disabled={busy}
                  value={binding&&!chosenDraft?'stale':binding?.id??''} onChange={e=>setBinding(links.find(d=>d.link.id===e.target.value)?.link)}>
                  <option value="">{t('不关联 · 只存系列卡')}</option>
                  {binding&&!chosenDraft&&<option disabled value="stale">{t('请重新选择草稿')}</option>}
                  {links.map(d=><option key={d.link.id} value={d.link.id} disabled={!d.sameBase}>
                    {d.name} · v{d.link.revision}{!d.sameBase?' · '+t('参考不同'):''}</option>)}
                </select>
              </label>
              {!!chosenDraft?.changes.length&&<p className="mb-2">{t('主要差异')}：{chosenDraft.changes.map(k=>t(k)).join(' · ')}</p>}
              <div className="flex gap-2"><Input className="h-8 text-xs" value={title} aria-label={t('系列名称')} maxLength={48} onChange={e=>setTitle(e.target.value)}/>
                <Button size="sm" variant="outline" disabled={busy||invalidRounds||invalidSeed||!!gridError} onClick={()=>void run(async()=>{shelfVersion.current++;setShelf(await saveCurrent(title));toast.success(t('已保存系列卡'))})}>{t('另存')}</Button></div>
              {shelf.map(s=><div className="mt-2 flex flex-wrap items-center gap-1 border-t pt-2" key={s.id}><b className="w-full break-all">{s.name} · {s.rows.length?t('{n} 轮',{n:s.rows.length}):t('仅设置')} · {new Date(s.date).toLocaleString()}</b>
                {s.rows.length>0&&<span className="w-full text-xs text-muted-foreground">{(()=>{
                const taken=takenRounds(queue.shoots?.[s.planId??s.id])
                const rest=s.rows.filter((row,i)=>!row.queued&&!taken.has(i+1))
                return t('已选 {n} · 已入队 {m} · 剩余 {left} 轮',{n:rest.filter(row=>row.selected).length,m:s.rows.length-rest.length,left:rest.length})
              })()}</span>}
                <Button size="sm" variant="outline" disabled={busy} onClick={()=>setInspecting(s)}>{t('系列卡预览')}</Button>
                {s.draft&&<span className="break-all">{links.find(r=>matchesLink(r.link,s.draft))?.name??t('请核对关联草稿')}</span>}
                {!!queue.shoots?.[s.planId??s.id]&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>setSurvey(s.planId??s.id)}>{t('整套选片')}</Button>}
                <Button size="sm" variant="secondary" disabled={busy||!s.rows.length} onClick={()=>loadCard(s,false)}>{t('载入计划')}</Button>
                {canReuseShots(s)&&!sheet&&<Button size="sm" variant="outline" disabled={busy||a.isPending} title={t('用当前人像和服装新建计划，不带旧提示词和任务。')} onClick={()=>borrowShots(s)}>{t('沿用镜头')}</Button>}
                <Button size="sm" variant="ghost" disabled={busy} onClick={()=>loadCard(s,true)}>{t('仅使用设置')}</Button>
                <Button size="icon-sm" variant="ghost" aria-label={t('删除系列卡')} disabled={busy} onClick={()=>deleteCard(s)}><Trash2/></Button></div>)}
            </details>
          </div>
          <div ref={display} className="min-w-0 bg-muted/30 p-4 md:overflow-y-auto">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <div className="mr-auto min-w-0"><h3 className="break-words text-base font-semibold">{!title||title==='我的写真'?t('我的写真'):title==='上次的写真'||Object.values(presets).includes(title)?t(title):title}</h3>
                <p className="text-xs text-muted-foreground">{t('{n} 轮 · {m} 轮待复核 · {k} 轮已选',{n:rendered.length,m:alerts,k:chosen.length})}</p></div>
              {!!rendered.length&&<>
              {!grid&&opts.mode!=='ordered'&&pending.some(r=>!r.pinned)&&<Button variant="outline" size="sm" disabled={busy||!!confirm} onClick={()=>setBatchEditing(true)}>{t('批量改灯')}</Button>}
              <Button variant="outline" size="sm" disabled={!!gaps.length||!pending.some(r=>!r.pinned)||opts.repeat||opts.mode==='ordered'||opts.mode==='distinct'&&rows.some(r=>r.pinned||r.queued)} onClick={()=>plan(true)}><RotateCw/>{t('重抽未锁定')}</Button>
              <Button size="sm" variant="outline" disabled={!rendered.length} onClick={()=>downloadPlan([['轮次','人像','服装','姿势','排表种子','实际提示词','警告','状态','阻止提交原因','服装视图','姿势图类型'],...rendered.map(r=>[String(r.i+1),...photoSlots.map(k=>r.recipe[k]?.id||''),String(r.seed??opts.seed),r.preview,r.warnings.join('；'),r.queued?'已入队':r.selected?'已选':'未选',r.issue||'',r.recipe.costume?.selectedView||'',poseFormat(r.recipe)])])}><Download/>{t('清单')}</Button></>}
            </div>
            {batch&&!confirm&&!!chosen.length&&<div className="mb-2">{tally}</div>}
            {batch&&!confirm&&review.mismatch&&<div className="mb-3">{checkLights}</div>}
            {isRunningHubProvider(provider)&&chosen.length>0&&!confirm&&<RunningHubPlanCheck provider={provider}
              model={config.providers[provider].model} apiKey={config.providers[provider].apiKey} locate={locateRound}
              rows={chosen.map(r=>({number:r.i+1,refs:r.refs}))} />}
            {stale?<p role="alert">{t('计划引用已失效或不可见的素材，请重新预览。')}</p>:!rendered.length?
              <div className="rounded-2xl border border-dashed bg-background p-5 text-center sm:p-8">
                <div className="mx-auto flex max-w-sm gap-3">{photoSlots.filter(k=>!sheet||k!=='costume').map(k=><div key={k} className="min-w-0 flex-1">
                  <Mini item={locks[k]||opts.start==='current'?recipe[k]:pools[k][0]} className="mb-2 aspect-[4/5] w-full rounded-xl"/>
                  <b className="block text-xs">{t(slotNames[k])}</b><span className="block text-xs text-muted-foreground">{locks[k]?t('固定'):opts.start==='current'?t('当前搭配'):t('{n} 个候选',{n:pools[k].length})}</span></div>)}</div>
                <h3 className="mt-6 font-semibold">{opts.start==='current'||allFixed?t('第一轮使用当前搭配'):t('先看搭配，再开始拍摄')}</h3>
                <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">{t('不必逐项设置。先点「预览计划」，不满意再换。')}</p>
                <p className="mt-4 text-xs text-teal-700 dark:text-teal-300">{t('这里只是搭配示例，不是生成结果。')}</p>
              </div>:
              <>
                {!!gaps.length&&<div role="status" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-xs">
                  <p className="mr-auto break-words">{t('第 {n} 轮参考不可用，保留原轮号。本次不会提交这些轮次。',{n:gaps.map(r=>r.i+1).join('、')})}</p>
                  <Button size="sm" variant="outline" onClick={()=>{setTab('alerts');moveToPlan()}}>{t('查看缺项')}</Button>
                </div>}
                {grid&&<TrialGrid planId={planId} source={opts.trial} art={opts.art} rows={rows} canCarry={!!original&&(!opts.trial||opts.trial.planId===original.planId)} carry={leaveTrial} toggle={i=>update(i,{selected:!rows[i].selected})}/>}
                {stats && <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border p-2 text-xs">
                  <span>已关联 {stats.planned} 份 · 已出图 {stats.done} · 待提交或进行中 {stats.pending} · 待处理或已跳过 {stats.attention}{stats.archived?' · 已移出队列 '+stats.archived:''}</span>
                  {!!pending.length&&<Button size="sm" disabled={busy} variant="secondary" onClick={()=>selectRows('all')}>选中剩余 {pending.length} 轮</Button>}
                  <Button size="sm" disabled={busy} variant="outline" onClick={()=>setSurvey(planId)}>{t('整套选片')}</Button>
                  <span>已入队轮次不会重发。失败、跳过及待确认项请回原批次处理。</span>
                  {changes&&<span role="status">与上次不同：{changes}。只影响未入队轮次。</span>}
                </div>}
                <div className="mb-3 flex flex-wrap gap-1">
                  {(['all','checked','alerts'] as const).map(k=><Button size="sm" key={k} variant={tab===k?'secondary':'ghost'} onClick={()=>setTab(k)}>{t({all:'全部',checked:'已选',alerts:'待复核'}[k])}</Button>)}
                  {tab==='alerts'?<>
                    <Button size="sm" className="ml-auto" variant="outline" disabled={!alerts} onClick={()=>selectRows('review')}>{t('仅选待复核')}</Button>
                    <Button size="sm" variant="outline" disabled={!alerts} onClick={()=>selectRows('clearReview')}>{t('排除待复核')}</Button>
                  </>:<>
                    <Button className="ml-auto" variant="ghost" size="sm" disabled={!pending.length} onClick={()=>selectRows(chosen.length?'none':'all')}>{chosen.length?t('全不选'):t('全选')}</Button>
                    {chosen.length>0&&chosen.length<pending.length&&<Button size="sm" variant="ghost" onClick={()=>selectRows('all')}>{t('全选')}</Button>}
                    <Button size="sm" variant="outline" disabled={!pending.length} title={t('仅勾选，不提交')} onClick={()=>selectRows('trial')}>{t('选前 {n} 轮 · {total} 张',{n:Math.min(pending.length,4),total:Math.min(pending.length,4)*opts.copies})}</Button>
                  </>}
                </div>
                <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,274px),1fr))]">
                {displayRows.map(r=><article key={r.i} tabIndex={-1} data-photo-round={r.i+1} className={cn('min-w-0 rounded-2xl border bg-background p-3 focus:ring-2 focus:ring-teal-600',r.selected&&'border-teal-600/50',r.queued&&'opacity-70')}>
                  <div className="mb-2 flex flex-wrap items-center gap-1">
                    <label className="mr-auto flex items-center gap-2 font-medium"><input type="checkbox" checked={r.selected} disabled={r.queued||!!r.missing?.length} className="size-4 accent-teal-700" onChange={e=>update(r.i,{selected:e.target.checked})}/>{t('第 {n} 轮',{n:r.i+1})}</label>
                    {r.queued?<span className="text-xs">{t('已入队')}</span>:<Button size="sm" aria-pressed={r.pinned} variant={r.pinned?'secondary':'ghost'} disabled={opts.start==='current'&&r.i===0} onClick={()=>update(r.i,{pinned:!r.pinned})}><Pin/>{r.pinned?t('已钉选'):t('钉选')}</Button>}
                    <Button size="sm" variant="outline" disabled={!!r.missing?.length||r.queued&&!r.submitted} onClick={()=>void run(async()=>{
                      if(changedFixedSlot(recipe,r.recipe,master))throw Error(unlockMessage)
                      if(window.confirm(t('将本轮参考和提示词送回合成台？不自动生成，原草稿可撤销。'))){await applyPhoto(await full(r.recipe),r.prompt,'manualHair'in r&&r.manualHair);setOpen(false)}
                    })}>{t('用此配方')}</Button>
                  </div>
                  <div className={cn('grid gap-2',sheet?'grid-cols-2':'grid-cols-3')}>{photoSlots.filter(k=>!sheet||k!=='costume').map(k=><div key={k} className="min-w-0"><button type="button" className="w-full min-w-0 rounded-xl text-left enabled:hover:bg-muted" key={k}
                    aria-label={t('第{n}轮重抽{slot}',{n:r.i+1,slot:t(slotNames[k])})} title={[photoTitle(r.recipe[k]),k==='pose'?poseFormat(r.recipe):r.recipe.costume&&k==='costume'?r.recipe.costume.selectedView:''].filter(Boolean).join(' · ')}
                    disabled={r.queued||!!r.missing?.length||locks[k]||r.pinned||opts.mode==='ordered'} onClick={()=>reroll(r.i,k)}>
                    <Mini item={r.recipe[k]} className="aspect-[4/5] w-full"/>
                    <span className="mt-1 flex items-center justify-center gap-1 text-xs">{r.queued||locks[k]||r.pinned?<Lock className="size-3"/>:<Dices className="size-3 text-teal-600"/>}{k==='pose'&&r.recipe.pose?.useDepth?t('姿势 · 深度'):t(slotNames[k])}</span>
                    <span className="block truncate text-center text-[11px] text-muted-foreground">{r.recipe[k]?photoTitle(r.recipe[k]):t('未使用')}</span>
                  </button>
                    {!r.queued&&!r.missing?.length&&!locks[k]&&!r.pinned&&!opts.repeat&&!grid&&opts.mode!=='ordered'&&(opts.start!=='current'||r.i>0)&&
                      <button type="button" aria-label={t('第{n}轮指定{slot}',{n:r.i+1,slot:t(slotNames[k])})}
                        className="mt-1 w-full rounded-md bg-teal-700/10 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-700/20 dark:text-teal-300"
                        onClick={()=>setGap({i:r.i,slot:k,replace:true})}>{k==='pose'?t('指定 / 机位'):t('指定')}</button>}
                  </div>)}</div>
                  {!grid&&!r.queued&&!r.missing?.length&&!r.pinned&&<div className="mt-2 flex flex-wrap items-center gap-1">
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={()=>setEditor(r.i)}>{t('分镜')}</Button>
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={()=>trialRow(r.i)}>{t('本轮试四格')}</Button>
                    {batch&&pools.costume.length>1&&canTryClothes(r,r.i,opts,locks)&&
                      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={()=>setFitting(r.i)}>{t('一镜试衣')}</Button>}
                    {opts.mode!=='ordered'&&!rows.some(row=>row.queued)&&([-1,1] as const).map(step=>
                      <Button key={step} size="sm" variant="ghost" className="h-7 px-2"
                        aria-label={t(step===-1?'上移第 {n} 镜':'下移第 {n} 镜',{n:r.i+1})}
                        disabled={!rows[r.i+step]||rows[r.i+step].pinned||!!rows[r.i+step].missing?.length}
                        onClick={()=>changeShot(r.i,step)}>{step===-1?'↑':'↓'}</Button>)}
                  </div>}
                  {!r.queued&&r.missing?.map(k=><Button size="sm" className="mt-2 mr-1" key={k} onClick={()=>setGap({i:r.i,slot:k})}>{t('补齐{slot}',{slot:t(slotNames[k])})}</Button>)}
                  <p className="mt-2 line-clamp-2 text-xs" title={t(r.info)}>{t(r.info)}</p>
                  {r.issue&&<p className="mt-1 text-xs text-destructive">{r.issue}</p>}
                  {!!r.warnings.length&&<p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{r.warnings.map(w=>t(w)).join(' ')}</p>}
                  {'review' in r&&r.review&&<DirectionCheck review={r.review} change={decision=>{
                    update(r.i,{decision})
                    if(tab==='alerts')setTab('all')
                  }}/>}
                  {!r.missing?.length&&(!r.queued||r.submitted)&&<details data-sent-references="" className="mt-2 border-t pt-2 text-xs">
                    <summary className="cursor-pointer font-medium">{t('发送清单与提示词')} · {provider==='comfyui'?t('工作流'):r.refs.length===1?t('1 张参考'):t('{n} 张参考',{n:r.refs.length})}</summary>
                    <p className="my-2 text-muted-foreground">{r.refs.map((ref,i)=><span key={i}>{i>0?' / ':''}<span tabIndex={-1} data-sent-slot={i+1} className="inline-block rounded focus:ring-2 focus:ring-teal-600">{t('图{n}',{n:i+1})} · {t(ref.label)}</span></span>)}</p>
                    <textarea className="mb-2 max-h-40 min-h-14 w-full rounded-lg border bg-background p-2" aria-label={t('第{n}轮补充要求',{n:r.i+1})} placeholder={t('只补充本轮，如：手包放在长凳上')} value={r.note} disabled={r.queued} maxLength={640} onChange={e=>update(r.i,{note:e.target.value,decision:undefined})}/>
                    <p className="whitespace-pre-wrap break-words leading-5">{r.preview}</p>
                    <Button className="mt-2" variant="outline" size="sm" onClick={()=>void run(async()=>{await navigator.clipboard.writeText(r.preview);toast.success(t('已复制提示词'))})}>{t('复制提示词')}</Button>
                  </details>}
                </article>)}
                </div>
                {!displayRows.length&&<p className="p-6 text-center text-sm">{t('此筛选下暂无搭配。')}</p>}
              </>}
          </div>
        </div>
        <div className={cn("shrink-0 space-y-2 overflow-y-auto border-t bg-background px-4 py-3",confirm?"max-h-[70dvh]":"max-h-[44dvh]")}>
          {batch&&!!total&&!busy&&<PermitSummary review={review} copies={opts.copies} hold={confirm==='hold'} invalid={maxNew===null} />}
          {!!confirm&&!busy&&<>{tally}{checkLights}</>}
          {error&&<p role="alert" className="text-xs text-destructive">{t(error)}</p>}
          {invalidCost&&batch&&<p className="text-xs text-destructive" role="alert">{t('请输入非负的有效单价，或清空单价。')}</p>}
          {confirm&&<p className="break-words text-xs font-medium">{t('所选轮次：{n}',{n:compactRounds(chosen.map(r=>r.i+1))})}</p>}
          {!total&&pending.length>0&&batch&&!error&&<p className="text-xs">{t('请先勾选要拍的镜头。')}</p>}
          {hiddenCount>0&&batch&&<div className="flex flex-wrap items-center justify-between gap-1 text-xs text-amber-700 dark:text-amber-300" role="status">
            {t('已选中 {n} 轮，其中 {m} 轮在当前筛选外，提交时也会包含。',{n:chosen.length,m:hiddenCount})}
            {!confirm&&!busy&&<Button size="sm" variant="ghost" onClick={()=>{setTab('checked');moveToPlan()}}>{t('查看已选')}</Button>}
          </div>}
          {!confirm&&batch&&!!rows.length&&!!window.batchOutput&&<div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1"><input type="checkbox" aria-label={t('本批存到文件夹')} disabled={!window.batchOutput||busy||!!confirm}
              checked={saveToFolder} onChange={e=>setSaveToFolder(e.target.checked)}/>{t('本批存到文件夹')}</label>
            <span className="text-muted-foreground">{saveToFolder?t('确认后选择位置，新建独立目录。私密或受限成片不外存，请留意云同步。'):t('逐张保存原图，不含配方与密钥。')}</span>
          </div>}
          {confirm&&!!gaps.length&&<p className="text-xs">{t('已跳过缺项：第 {n} 轮。未补齐的轮次不会重新排号。',{n:gaps.map(r=>r.i+1).join('、')})}</p>}
          {confirm&&keepForLater&&<p className="text-xs">{t('将先保存本机续拍系列卡，方便重开后接着拍。不会另存手写提示词。')}</p>}
          {confirm&&stats&&<p className="text-xs">{t('续拍：仅处理未入队的第 {n} 轮。',{n:chosen.map(r=>r.i+1).join('、')})}{changes?t('与上次不同：{items}。',{items:changes}):t('未检测到参数变化。')}</p>}
          {busy?<p className="flex items-center gap-2 text-sm"><LoaderCircle className="size-4 animate-spin"/>{t('正在核对参考与计划…')}</p>:confirm?
            <div className="flex flex-wrap items-center gap-2"><p className="mr-auto break-words text-sm">
              {confirm==='send'?t('将向 {provider} 提交，可能产生费用',{provider:t(PROVIDER_META[provider].name)}):t('仅加入待提交队列，不调用生图接口')}：
              {saveToFolder&&t('本批存到文件夹')}{' '}
              {opts.serial?t('顺序执行。'):t('并发执行。')}
              {confirm==='send'&&t('以平台回执为准。')}
              {estimateText(confirm==='hold')}{chosen.some(r=>r.warnings.length)&&t('包含待复核项。')}</p>
            <Button size="sm" data-review-back="" variant="outline" onClick={()=>setConfirm(null)}>{t('返回检查')}</Button>
            <Button size="sm" disabled={disabled||invalidCost||stale||!total||confirm==='send'&&(queue.submissionPaused||!sending)} onClick={()=>void run(()=>submit(confirm==='hold'))}>{confirm==='send'?t('确认提交'):t('确认暂存')}</Button></div>:
          !rows.length?<div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span role="status" className="mr-auto font-medium">{previewHint}</span>
            {!loadingPools&&!invalidRounds&&blocker&&<Button type="button" size="sm" variant="outline" onClick={()=>{
              if(needsPortrait||needsRef)setPicker('portrait')
              else if(customPoseConflict)setup({lens:{...opts.lens,full:false}})
              else if(problemSlot)rangeButton.current?.click()
              else setup({start:'pool'})
            }}>{needsPortrait||needsRef?t('选择图片'):customPoseConflict?t('取消全身限制'):problemSlot?t('调整{slot}范围',{slot:t(slotNames[problemSlot])}):t('从候选开始')}</Button>}
            {!blocker&&batch&&<label className="flex items-center gap-1"><input type="checkbox" checked={opts.serial} aria-label={t('顺序执行')} onChange={e=>setup({serial:e.target.checked},false)}/> {t('顺序执行')}</label>}
            {!blocker&&<Button className="bg-teal-800 px-7 text-white hover:bg-teal-700 max-sm:w-full" onClick={()=>plan()} disabled={cannotPreview}>{t('预览计划')}</Button>}
          </div>:
          batch?<div className="flex flex-wrap items-center gap-2 text-xs">
            <label>{t('每轮')} <select className={cn(field,'w-auto')} aria-label={t('每轮张数')} value={opts.copies} onChange={e=>setup({copies:Number(e.target.value)},false)}>{[1,2,4,8].map(n=><option key={n} value={n}>{n===1?t('1 张'):t('{n} 张',{n})}</option>)}</select></label>
            <label><input type="checkbox" checked={opts.serial} aria-label={t('顺序执行')} onChange={e=>setup({serial:e.target.checked},false)}/> {t('顺序执行')}</label>
              {opts.serial&&<SerialPermit compact total={total} value={permit} set={setPermit} />}
              <Input className="h-8 w-24 text-xs" type="number" min={0} step="any" aria-invalid={invalidCost} aria-label={t('单任务费用')} placeholder={t('单价选填')} value={cost} onChange={e=>setCost(e.target.value)}/>
            <b className="mr-auto max-md:w-full">{!invalidCost&&estimateText()}</b>
            <Button size="sm" className="max-md:h-auto max-md:min-h-8 max-md:flex-1 max-md:whitespace-normal" variant="outline" disabled={disabled||invalidCost||!total||stale||!!gridError} onClick={()=>launch('hold')}>{t('保存为待提交')}</Button>
            <Button size="sm" className="bg-teal-800 text-white hover:bg-teal-700 max-md:h-auto max-md:min-h-8 max-md:flex-1 max-md:whitespace-normal" disabled={disabled||!!gridError||maxNew===null||invalidCost||!total||stale||queue.submissionPaused} onClick={()=>launch('send')}>{t('提交所选')}</Button>
          </div>:<p className="text-xs">{t('当前渠道可预览和逐轮使用配方。批量执行请在合成台选择真真 AI 或 RunningHub。')}</p>}
          {total>70&&<p className="text-xs text-amber-700 dark:text-amber-300">{t('历史仅保留最近 80 张（含保留图），建议分批提交，并及时归档下载。')}</p>}
        </div>
      </DialogContent>
    </Dialog>
    {open&&inspecting&&<SeriesInspector card={inspecting} drafts={links} busy={busy} close={()=>setInspecting(undefined)}
      catalog={catalog} restore={()=>restoreBound(inspecting)} />}
    {open&&survey&&<PlanSurvey planId={survey} close={()=>setSurvey(undefined)} locate={locate?(id,item)=>{
      if(!locate(id,item))return false
      setSurvey(undefined);setShelfOpen(false);setOpen(false)
      return true
    }:undefined}/>}
  </>
}
