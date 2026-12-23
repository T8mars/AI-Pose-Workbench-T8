import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDownIcon, Dice5Icon, RotateCcwIcon, ScissorsIcon } from 'lucide-react'
import { portraitsQuery } from '@/api/gallery'
import { Button } from '@/components/ui/button'
import { limitNewSubmissions, watchRuntime } from '@/lib/runtimeHealth'
import { useStudio } from '@/store/studioStore'
import { t } from '@/i18n'
import { generationPreflight } from '@/lib/generationPreflight'
import { isBatchProvider, type PhotoBatchPlan } from '@/lib/seedanceBatch'
import { styleCardPrompt } from '@/lib/stylePresets'
import { buildStudioRecipePrompt } from '@/services/aiGenerator'
import { toast } from '@/lib/notifications'
import { COLORS, FRINGES, HAIR_GROUPS, HAIR_STYLES, INITIAL_HAIR, LENGTHS, activeHair,
  cleanHairStyle, compatibleLength, followPortrait, hairLabel, normalizeHair, replaceHairLayer,
  uniqueStyles, withHairStyle } from '@/lib/hairDesign'
import type { HairChoice } from '@/types/gallery'

const control='h-9 min-w-0 w-full rounded-lg border bg-background px-2 text-sm'
const samples=['柔顺直发','法式大波浪','低马尾','慵懒盘发']

export function HairDesigner({ disabled, serial, privateDraft, referenceIssue }:{
  disabled:boolean;serial:boolean;privateDraft:boolean;referenceIssue?:string
}){
  const {recipe,apiConfig,customPrompt,updateApiConfig,setCustomPrompt,seedanceBatch,activeTask}=useStudio()
  const [open,setOpen]=useState(false)
  const [custom,setCustom]=useState<string|null>(null)
  const [filter,setFilter]=useState('')
  const pressure=useSyncExternalStore(watchRuntime,limitNewSubmissions,()=>false)
  const [trial,setTrial]=useState(false)
  const [picked,setPicked]=useState<string[]>(samples)
  const [message,setMessage]=useState('')
  const sending=useRef(false)
  const available=Boolean(recipe.portrait && !recipe.editBranch && !(apiConfig.activeProvider==='comfyui'&&apiConfig.comfyuiParams.inputMode==='t2i'))
  const catalog=useQuery({...portraitsQuery,enabled:open&&available})
  const selected=activeHair(recipe,apiConfig)
  const choice=selected??INITIAL_HAIR
  const canTrial=isBatchProvider(apiConfig.activeProvider)&&!privateDraft
  const library=useMemo(()=>open?[...new Set((catalog.data??[]).filter(x=>!choice.length||x.发长===choice.length)
    .map(x=>cleanHairStyle(x.发型名称)).filter(n=>n&&n!=='标准基础款'&&!HAIR_STYLES.includes(n)))].sort((a,b)=>a.localeCompare(b,'zh-CN')):[],
    [open,catalog.data,choice.length])
  const names=filter.trim()?library.filter(name=>name.toLowerCase().includes(filter.trim().toLowerCase())):library
  const styleKey=choice.style
  function apply(patch:Partial<HairChoice>) {
    const hair=normalizeHair({...choice,...patch})
    updateApiConfig({hair})
    if(!hair && customPrompt!==null)setCustomPrompt(followPortrait(customPrompt))
    setMessage('')
  }
  function setStyle(style:string) {
    setFilter('')
    setCustom(null)
    apply(withHairStyle(choice,style))
  }
  function shuffle() {
    const pool=HAIR_STYLES.filter(s=>s!==styleKey && compatibleLength(s,choice.length))
    if(pool.length)setStyle(pool[Math.floor(Math.random()*pool.length)])
  }
  function toggle(style:string) {
    if(!picked.includes(style)&&picked.length>=6){setMessage(t('最多选择 6 款发型。'));return}
    setPicked(prev=>prev.includes(style)?prev.filter(s=>s!==style):[...prev,style])
    setMessage('')
  }
  const styles=uniqueStyles(picked)
  const rows:PhotoBatchPlan['rows']=!trial?[]:styles.map(style=>{
    const hair=withHairStyle(choice,style)
    const config={...apiConfig,hair}
    const raw=customPrompt===null?buildStudioRecipePrompt(recipe,config):replaceHairLayer(customPrompt,recipe,config)
    return {recipe,hair,label:hairLabel(hair),prompt:styleCardPrompt(raw,config.stylePreset,config.styleCardNote,customPrompt!==null)}
  })
  const blocked=!!activeTask||disabled||serial
  const paused=pressure||seedanceBatch.submissionPaused
  async function submit(hold:boolean){
    if(sending.current||!available||!canTrial||!rows.length||blocked||(!hold&&paused))return
    if(referenceIssue){setMessage(t(referenceIssue));return}
    for(const row of rows){
      const check=generationPreflight({...apiConfig,hair:row.hair},recipe,row.prompt,1,undefined,{requireKey:!hold})
      if(check.issue){setMessage(t(check.issue));return}
    }
    if(!hold && !window.confirm(t('将按顺序提交 {n} 个生成任务，每款 1 张，可能产生费用。确认继续？',{n:rows.length})))return
    sending.current=true
    setMessage('')
    try{
      const ok=await seedanceBatch.drive({director:{title:t('发型试戴'),serial:true,hold,rows}})
      if(ok){
        setMessage(hold?t('已存为待提交，未调用生成接口。'):t('已加入单并发队列。'))
        toast.success(hold?t('已存为待提交，未调用生成接口。'):t('已加入单并发队列。'))
        setTrial(false)
      }
    }finally{sending.current=false}
  }

  if(recipe.editBranch)return null
  return <section className="col-span-full min-w-0 rounded-xl border bg-background">
    <button type="button" aria-expanded={open} aria-controls="hair-design-panel" onClick={()=>setOpen(!open)}
      className="flex w-full min-w-0 items-center gap-2 p-3 text-left text-sm">
      <ScissorsIcon className="size-4 shrink-0 text-muted-foreground"/>
      <span className="shrink-0 font-medium">{t('发型设置')}</span>
      <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{selected?hairLabel(selected):t('跟随参考人像')}</span>
      <ChevronDownIcon className={'size-4 shrink-0 transition-transform '+(open?'rotate-180':'')}/>
    </button>
    {open&&<div className="space-y-3 border-t p-3" id="hair-design-panel">
      {!available?<p className="text-xs text-muted-foreground">{t('请先选择人像并使用图生图模式。')}</p>:<>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={recipe.portrait?.发型名称}>
            {recipe.portrait?.source==='upload'?t('上传人像'):[recipe.portrait?.发长,recipe.portrait?.发型名称].filter(Boolean).join(' · ')}
          </div>
          <Button size="sm" variant="outline" onClick={shuffle} disabled={disabled}><Dice5Icon/>{t('随机发型')}</Button>
          <Button size="sm" variant="ghost" onClick={()=>{setCustom(null);setFilter('');apply(INITIAL_HAIR)}} disabled={!selected&&custom===null&&!filter}>
            <RotateCcwIcon/>{t('跟随原图')}</Button>
        </div>
        {library.length>40&&<div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-2">
          <input type="search" maxLength={40} aria-label={t('搜索人像库发型')} value={filter}
            placeholder={t('搜索人像库发型，如狼尾、侧分、微卷')}
            className="h-9 min-w-0 flex-1 bg-transparent px-1 text-sm"
            onChange={e=>setFilter(e.target.value)}/>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{names.length} / {library.length}</span>
        </div>}
        {filter.trim()&&<div className="flex flex-wrap gap-1 text-xs">
          {names.slice(0,6).map(name=><button type="button" key={name} className="rounded-md border px-2 py-1 hover:bg-muted"
            onClick={()=>setStyle(name)}>{name}</button>)}
          {!names.length&&<span className="text-muted-foreground">{t('未匹配图库款式，可选择自定义发型。')}</span>}
        </div>}
        <div className="grid min-w-0 grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <label className="min-w-0 space-y-1.5"><span>{t('发型款式')}</span>
            <select className={control} aria-label={t('发型款式')} value={custom!==null?'custom':styleKey}
              onChange={e=>e.target.value==='custom'?setCustom(styleKey):setStyle(e.target.value)}>
              <option value="">{t('跟随参考人像')}</option>
              <option value="custom">{t('自定义发型')}</option>
              {styleKey&&!names.includes(styleKey)&&!HAIR_STYLES.includes(styleKey)&&<option value={styleKey}>{styleKey}</option>}
              {HAIR_GROUPS.map(([group,...items])=><optgroup key={group} label={t(group)}>
                {items.map(style=><option key={style} value={style}>{t(style)}</option>)}
              </optgroup>)}
              {names.length>0&&<optgroup label={t('人像库发型')}>{names.map(name=><option key={name} value={name}>{name}</option>)}</optgroup>}
            </select>
          </label>
          {([['length',t('发长'),LENGTHS,t('自动匹配')],['fringe',t('刘海'),FRINGES,t('自动匹配')],
            ['color',t('发色'),COLORS,t('保持原发色')]] as const).map(([key,label,values,placeholder])=>
            <label key={key} className="min-w-0 space-y-1.5"><span>{label}</span>
              <select className={control} aria-label={label} value={choice[key]} onChange={e=>{if(key==='length')setFilter('');apply({[key]:e.target.value})}}>
                <option value="">{placeholder}</option>
                {values.map(value=><option key={value} value={value} disabled={key==='length'&&!compatibleLength(styleKey,value)}>{t(value)}</option>)}
              </select>
            </label>)}
        </div>
        {custom!==null&&<div className="flex gap-2">
          <input value={custom} maxLength={48} className={control} placeholder={t('例如：松散侧编发')} aria-label={t('自定义发型')}
            onChange={e=>setCustom(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&cleanHairStyle(custom))setStyle(custom.trim())}}/>
          <Button size="sm" disabled={!cleanHairStyle(custom)} onClick={()=>setStyle(custom.trim())}>{t('应用')}</Button>
        </div>}
        <p className="text-xs leading-5 text-muted-foreground">
          {t('保留人物身份。所选发型会应用到后续生成和写真导演，直到切回跟随原图。')}
        </p>
        {canTrial&&<Button variant={trial?'secondary':'outline'} size="sm" aria-expanded={trial}
          onClick={()=>{setTrial(x=>!x);setMessage('')}}>{t('发型试戴')}</Button>}
        {trial&&canTrial&&<div className="space-y-3 rounded-lg bg-muted/55 p-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>{t('同一人像、服装和姿势，选择 2–6 款')}</span>
            <button type="button" className="shrink-0 underline" onClick={()=>{setPicked([]);setMessage('')}}>{t('清空选择')}</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[...new Set([...(styleKey?[styleKey]:[]),...picked,...HAIR_STYLES])].map(s=>
              <button key={s} type="button" aria-pressed={picked.includes(s)} onClick={()=>toggle(s)}
                className={'max-w-full break-words rounded-full border px-2.5 py-1.5 text-xs '+(picked.includes(s)?'bg-primary text-primary-foreground':'bg-background')}>
                {picked.includes(s)?(picked.indexOf(s)+1)+'. ':''}{t(s)}
              </button>)}
          </div>
          <strong className="block text-sm">{t('共 {n} 个任务，每款 1 张，按顺序生成',{n:picked.length})}</strong>
          {rows.map(row=><details className="text-xs" key={row.label}>
            <summary className="cursor-pointer">{row.label}</summary>
            <p className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background p-2">{row.prompt}</p>
          </details>)}
          {serial&&<p className="text-sm">{t('请先关闭循环生成，避免叠加提交。')}</p>}
          {seedanceBatch.submissionPaused&&<p className="text-xs">{t('新提交已暂停，请先允许新提交。')}</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!rows.length||blocked||paused} onClick={()=>void submit(false)}>{t('开始试戴')}</Button>
            <Button variant="outline" disabled={!rows.length||blocked} onClick={()=>void submit(true)}>{t('保存本组为待提交')}</Button>
          </div>
          {seedanceBatch.error&&<p role="alert" className="text-sm text-destructive">{t(seedanceBatch.error)}</p>}
        </div>}
        {message&&<p role="status" className="text-sm">{message}</p>}
      </>}
    </div>}
  </section>
}
