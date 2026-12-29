import { field } from './photoFields'
import { type Ref, useMemo, useState } from 'react'
import { Check, ImageOff, Lock, SlidersHorizontal, Shuffle, X } from 'lucide-react'
import { Dialog,DialogContent,DialogTitle,DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { poseThumbPath,referenceImageUrl } from '@/lib/recipeImages'
import { photoTitle, type PhotoSlot, type PhotoItem } from '@/lib/photoPlan'
import type { ReferenceShortcuts } from '@/lib/referenceShortcuts'
import { PoseAlternatives } from '@/components/common/PoseAlternatives'
import { t,useLang } from '@/i18n'
import { galleryMatcher } from '@/lib/gallerySearch'
import { category,slotCandidates,refId,slotNames,type Selection,type Scope } from '@/lib/photoPools'
import { cn } from '@/lib/utils'

const scopeLabels:Record<Scope,string>={library:'内置随机',similar:'同类随机',starred:'收藏随机',custom:'自定义库',chosen:'指定清单'}
export function Mini({item,className=''}:{item:PhotoItem|null;className?:string}){
  const [failed,setFailed]=useState('')
  if(!item)return <span className={cn('grid place-items-center rounded-md bg-muted text-xs text-muted-foreground',className)}>{t('空')}</span>
  const src=referenceImageUrl('体系' in item?poseThumbPath(item):item.缩略图)
  const unavailable=failed===src
  return <span className={cn('relative block overflow-hidden rounded-md bg-muted',className)}>
    <img src={src} loading="lazy" alt={photoTitle(item)} referrerPolicy="no-referrer"
      onError={()=>setFailed(src)} onLoad={()=>setFailed('')}
      className={cn('size-full object-contain',unavailable&&'opacity-0')}/>
    {unavailable&&<span title={t('暂无预览')} className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground">
      <ImageOff className="size-4"/><span className="max-w-full truncate">{t('暂无预览')}</span>
    </span>}
  </span>
}
export function PhotoRange({slot,locked,master,change,filter:committed,items,choices:current,base,stars,rangeButton}:{
  rangeButton?:Ref<HTMLButtonElement>
  slot:PhotoSlot;locked:boolean;master?:boolean;change:(locked:boolean,value:Selection)=>void;filter:Selection
  stars:ReferenceShortcuts[PhotoSlot];items:PhotoItem[];choices:(PhotoItem|null)[];base:PhotoItem|null
}){
  const [draft,setDraft]=useState<Selection|null>(null)
  const open=!!draft
  const filter=draft??committed
  const lang=useLang()
  const choices=useMemo(()=>draft?slotCandidates(items,base,draft,stars,lang).choices:[],[draft,items,base,stars,lang])
  const [query,setQuery]=useState('')
  const [limit,setLimit]=useState(48)
  const [only,setOnly]=useState(false)
  // Switching to an ordered list on the first click must not throw the user
  // back to page one of the entire gallery.
  const [browsing,setBrowsing]=useState<Selection|null>(null)
  const name=slotNames[slot]
  function begin(next=committed){
    setBrowsing(null);setOnly(false);setQuery('');setLimit(48);setDraft(next)
  }
  function commit(){
    if(!draft||!choices.length||unavailable>0)return
    if(locked||JSON.stringify(draft)!==JSON.stringify(committed))change(false,draft)
    setDraft(null)
  }
  const chosen=new Map(filter.chosen.map((id,i)=>[id,i+1]))
  const unavailable=filter.scope==='chosen'?chosen.size-choices.length:0
  const origin=useMemo(()=>open&&browsing?slotCandidates(items,base,browsing,stars,lang).choices:items,
    [open,browsing,items,base,stars,lang])
  const possible=filter.scope==='chosen'&&!only?origin:choices
  const matches=!open?[]:filter.scope!=='chosen'||!query.trim()?possible:possible.filter(galleryMatcher(query,lang))
  const patch=(obj:Partial<Selection>)=>{setLimit(48);setDraft({...filter,...obj})}
  const select=(list:string[])=>{
    if(filter.scope!=='chosen'){
      setBrowsing({...filter,keyword:''})
      setQuery(filter.keyword)
    }
    setDraft({...filter,scope:'chosen',chosen:list})
    if(!list.length){setOnly(false);setQuery('')}
  }
  const addMatches=()=>{
    const added=matches.map(refId).filter(id=>filter.scope!=='chosen'||!chosen.has(id))
    if(added.length>100&&!window.confirm('将把 '+added.length+' 项加入清单（含未展开的匹配项），继续吗？'))return
    select([...new Set([...(filter.scope==='chosen'?filter.chosen:[]),...added])])
    setQuery('');setLimit(48);setOnly(true)
  }
  const preview=locked?base:current[0]??null
  return <div className={cn('rounded-xl border bg-background p-2.5',locked&&'border-emerald-500/35 bg-emerald-500/5')}>
    <div className="flex items-center gap-2">
      <Mini item={preview} className="h-12 w-10 shrink-0"/>
      <div className="min-w-0 flex-1"><div className="mb-1 flex items-center justify-between gap-2">
        <b>{t(name)}</b><span className="truncate text-[11px] text-muted-foreground">{locked?base?photoTitle(base):t('未使用'):t('{n} 个候选',{n:current.length})}</span>
      </div>
      <div className="flex items-center gap-1">
        {master ? <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/10 px-2 py-1 text-xs"><Lock className="size-3" />{t('合成台已固定')}</span> : <>
        <button type="button" aria-pressed={locked} aria-label={t(locked?'解锁{slot}':'固定{slot}',{slot:t(name)})} className="rounded-md border bg-background p-1.5 hover:bg-muted" onClick={()=>change(!locked,committed)}>
          {locked?<Lock className="size-3.5 text-emerald-600"/>:<Shuffle className="size-3.5"/>}</button>
        <select aria-label={t('{slot}换样方式',{slot:t(name)})} className={field} value={locked?'fixed':committed.scope}
          onChange={e=>{
            const val=e.target.value
            if(val==='fixed')change(true,committed)
            else if(val==='chosen')begin({...committed,scope:'chosen',categories:[],keyword:''})
            else change(false,{...committed,scope:val as Scope,categories:[],keyword:''})
          }}>
          <option value="fixed">{t('固定当前{slot}',{slot:t(name)})}</option>
          {Object.entries(scopeLabels).map(([k,label])=><option key={k} value={k}>{t(label)}</option>)}
        </select>
        {!locked&&<Button ref={rangeButton} variant="ghost" size="icon-sm" aria-label={t('{slot}候选范围',{slot:t(name)})} title={t('选择候选范围')} onClick={()=>begin()}><SlidersHorizontal/></Button>}
        </>}
      </div></div>
    </div>
    {!locked&&<button className="mt-2 w-full truncate text-left text-[11px] text-muted-foreground hover:text-foreground" onClick={()=>begin()}>
      {committed.scope==='chosen'?t('清单 {n} 项 · 点击编辑',{n:committed.chosen.length}):(committed.categories.map(k=>t(k)).join('、')||t('全部分类'))+(committed.keyword?' · '+committed.keyword:'')+' · '+t('筛选 / 指定图片')+' ›'}</button>}
    <Dialog open={open} onOpenChange={next=>{if(!next)setDraft(null)}}>
      <DialogContent onKeyDown={e=>{
        // A quick Escape after the range shortcut may precede the document-level handler.
        if(e.key==='Escape'&&e.target instanceof Element&&e.target.closest('[role="dialog"]')===e.currentTarget){
          e.preventDefault()
          setDraft(null)
        }
      }} className="flex h-[min(84dvh,46rem)] flex-col gap-3 overflow-y-auto p-4 sm:max-w-4xl sm:p-6">
        <DialogTitle>{name}候选范围</DialogTitle>
        <DialogDescription>点图可按顺序指定清单。「完成选择」后生效，取消或关闭保留原计划。</DialogDescription>
        <div className="flex flex-wrap gap-2">
          <select className={cn(field,'w-32')} aria-label="范围来源" value={filter.scope} onChange={e=>{setBrowsing(null);setOnly(false);setQuery('');patch({scope:e.target.value as Scope,categories:[],keyword:''})}}>
            {Object.entries(scopeLabels).map(([k,label])=><option key={k} value={k}>{t(label)}</option>)}
          </select>
          {filter.scope!=='chosen'?<>
            <Input className="h-8 min-w-32 flex-1" value={filter.keyword} placeholder="用关键词限制随机范围" onChange={e=>patch({keyword:e.target.value})}/>
            <select className={cn(field,'max-w-52')} value="" aria-label="添加分类" onChange={e=>{const key=e.target.value;if(key)patch({categories:[...new Set([...filter.categories,key])]})}}>
              <option value="">＋ 加入分类（可多选）</option>
              {[...new Set(items.map(category).filter(Boolean))].map(x=><option key={x}>{x}</option>)}
            </select>
          </>:<>
            <Input className="h-8 min-w-32 flex-1" placeholder="搜索名称、编号、角度" value={query} onChange={e=>{setLimit(48);setQuery(e.target.value)}}/>
            {browsing&&!only&&<Button size="sm" variant="outline" onClick={()=>{setBrowsing(null);setLimit(48)}}>{t('查看全部来源')}</Button>}
            <Button size="sm" variant={only?'secondary':'outline'} aria-pressed={only} disabled={!chosen.size} onClick={()=>{setQuery('');setLimit(48);setOnly(v=>!v)}}>仅已选 {chosen.size}</Button>
            <Button size="sm" variant="outline" disabled={!chosen.size} onClick={()=>select([])}>清空清单</Button>
          </>}
        </div>
        {unavailable>0&&<div className="flex flex-wrap items-center gap-2 text-xs" role="status">清单有 {unavailable} 项被筛选或已失效
          <Button size="sm" variant="outline" onClick={()=>select(choices.flatMap(x=>x?[refId(x)]:[]))}>移除不可用项</Button></div>}
        {filter.scope!=='chosen'&&filter.categories.length>0&&<div className="flex max-h-20 flex-wrap gap-1 overflow-auto">{filter.categories.map(c=><Button key={c} size="sm" variant="secondary" onClick={()=>patch({categories:filter.categories.filter(x=>x!==c)})}>{c}<X/></Button>)}</div>}
        <div className="min-h-28 flex-1 overflow-y-auto">
          {!matches.length&&slot==='pose'&&<PoseAlternatives value={filter.scope==='chosen'?query:filter.keyword}
            choose={value=>{if(filter.scope==='chosen'){setQuery(value);setLimit(48)}else patch({keyword:value})}}
            count={match=>(filter.scope==='chosen'?possible:slotCandidates(items,base,{...filter,keyword:''},stars,lang).choices).filter(match).length}/>}
          {!matches.length&&<p className="my-10 text-center text-muted-foreground">{t('没有候选，请更换来源、视角或筛选条件。')}</p>}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">{matches.slice(0,limit).map(x=>{
            const id=refId(x),picked=filter.scope==='chosen'&&chosen.has(id)
            return <button key={id} title={photoTitle(x)} aria-pressed={picked} className={cn('relative overflow-hidden rounded-xl border p-1 text-left hover:border-primary',picked&&'border-emerald-500 bg-emerald-500/10')}
              onClick={()=>select(picked?filter.chosen.filter(k=>k!==id):[...(filter.scope==='chosen'?filter.chosen:[]),id])}>
              <Mini item={x} className="aspect-[4/5] w-full"/>
              {picked&&<span className="absolute right-2 top-2 inline-flex items-center rounded-full bg-emerald-700 px-2 text-xs text-white"><Check className="size-3"/>{chosen.get(id)}</span>}
              <span className="block truncate p-1 text-xs">{photoTitle(x)}</span>
            </button>
          })}</div>
          {matches.length>limit&&<Button className="my-2 w-full" variant="ghost" onClick={()=>setLimit(v=>v+60)}>加载更多</Button>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>匹配 {matches.length} · 候选 {choices.length}</span>
          <Button size="sm" variant="outline" disabled={!matches.length||filter.scope==='chosen'&&matches.every(x=>chosen.has(refId(x)))} onClick={addMatches}>匹配项加入清单</Button>
          <Button size="sm" variant="ghost" onClick={()=>setDraft(null)}>取消</Button>
          <Button size="sm" disabled={!choices.length||unavailable>0} onClick={commit}>完成选择</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
}
