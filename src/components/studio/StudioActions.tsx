import { useContext, useRef, useState } from 'react'
import { StudioActionMount } from '@/lib/studioActionMount'
import { createPortal } from 'react-dom'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, ClipboardList, LoaderCircleIcon, SparklesIcon } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { BATCH_COUNTS } from '@/lib/seedanceBatch'
import { protectDismissal } from '@/lib/dismissal'
import { type Intent,sameIntent } from '@/lib/submitIntent'
import { t } from '@/i18n'

type Props={
  channel:string; model:string; refs:number; total:number; allowed:number; busy?:string; label:string
  batch:boolean; serial:boolean; disabled:boolean; holdDisabled:boolean
  issue?:string; noKey:boolean; view?:()=>void; check:()=>void
  change:(count:number)=>void; submit:(hold:boolean)=>void
  intent:()=>Intent
}

// The shell reserves a real row. No controls sit behind a floating submit button.
export function StudioActions(p:Props) {
  const mount=useContext(StudioActionMount)
  const [review,setReview]=useState<Intent>()
  const main=useRef<HTMLButtonElement>(null)
  const reviewNeeded=p.total>1||p.serial
  const stale=review&&!sameIntent(review,p.intent())
  const label=p.busy??(reviewNeeded?t('核对 {n} 个任务',{n:p.total}):p.label)
  const hint=p.issue || [p.channel,p.model].filter(Boolean).join(' · ')
  function act(e:MouseEvent) {
    if(p.disabled)return
    if(p.issue){p.check();return}
    if(!reviewNeeded){p.submit(false);return}
    protectDismissal(e)
    setReview(p.intent())
  }
  const content=<div data-studio-actions="" role="region" aria-label={t('生成操作')}
    onKeyDownCapture={e=>{if(e.repeat && (e.key==='Enter'||e.key===' '))e.preventDefault()}}
    className="@container/actions border-t bg-background px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-3px_12px_rgb(0_0_0/0.035)] sm:px-6">
    <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-2 gap-y-1.5">
      <div className="flex min-w-0 flex-1 basis-full items-center gap-2 @2xl/actions:basis-36">
        {p.noKey?<Button asChild size="sm" variant="outline" className="h-8 min-w-0 shrink px-2 text-xs"><Link to="/settings" aria-label={t('配置 API Key')}><span className="truncate">{p.channel} · {t('配置 API Key')}</span></Link></Button>:
          <button type="button" onClick={p.check} title={hint} id="studio-draft-hint"
            className={`min-w-0 flex-1 truncate rounded-md px-1 py-1 text-left text-xs underline-offset-4 hover:underline focus-visible:outline-2 ${p.issue?'text-destructive':'text-muted-foreground'}`}>
            {p.issue||<><b className="text-foreground">{p.channel}</b> · {p.model}</>}
          </button>}
        {p.view && <Button type="button" size="sm" variant="secondary" className="h-8 shrink-0 px-2 text-xs"
          onClick={p.view}>{t('查看本次')}<ArrowUpRight className="size-3.5"/></Button>}
      </div>
      {p.batch && !p.serial && <div role="group" aria-label={t('出图数量')} className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted p-0.5">
        <span className="hidden px-2 text-xs @4xl/actions:inline">{t('出图数量')}</span>
        {BATCH_COUNTS.map(n=><Button key={n} size="sm" type="button" variant={n===p.total?'default':'ghost'}
          aria-pressed={n===p.total} className="h-8 w-7 px-0 tabular-nums transition-colors @lg/actions:w-9" onClick={()=>p.change(n)}>{n}</Button>)}
      </div>}
      <div className="flex min-w-0 flex-1 items-center gap-1 @2xl/actions:flex-none">
        <Button ref={main} type="button" data-studio-submit="" onClick={e=>act(e.nativeEvent)}
          disabled={p.disabled} aria-describedby={p.issue&&!p.noKey?'studio-draft-hint':'studio-submit-description'}
          className="h-auto min-h-10 min-w-0 flex-1 gap-1 px-2 py-1.5 text-sm font-semibold whitespace-normal transition-colors @lg/actions:min-w-40">
          {p.busy?<LoaderCircleIcon className="size-4 animate-spin"/>:<SparklesIcon className="hidden size-4 @sm/actions:block"/>}
          {label}
          {!p.busy && !reviewNeeded && p.batch && p.label===t('生成角色图') && <span aria-hidden="true" className="text-xs opacity-90">· {t('{n} 张',{n:1})}</span>}
        </Button>
        {p.batch && !p.serial && <Button type="button" variant="outline" disabled={p.holdDisabled} className="h-10 px-2 transition-colors"
          aria-label={t('保存为待提交')} title={t('保存为待提交')} onClick={()=>p.submit(true)}>
          <ClipboardList className="size-4"/>
          <span className="hidden text-xs @min-[21rem]/actions:inline @md/actions:hidden">{t('暂存')}</span>
          <span className="hidden text-xs @md/actions:inline">{t('保存为待提交')}</span>
        </Button>}
      </div>
    </div>
    {(!p.issue||p.noKey)&&<span className="sr-only" id="studio-submit-description">{p.issue||t('共 {total} 项 · 本次允许 {n} 项 · 其余 {rest} 项待确认',{total:p.total,n:p.allowed,rest:p.total-p.allowed})}</span>}
    <Dialog open={!!review} onOpenChange={v=>{if(!v)setReview(undefined)}}>
      <DialogContent className="max-h-[90dvh] overflow-auto" onCloseAutoFocus={e=>{e.preventDefault();main.current?.focus({preventScroll:true})}}
        onPointerDownOutside={e=>protectDismissal(e.detail.originalEvent)}
        onClickCapture={e=>{if((e.target as HTMLElement).closest('[data-slot="dialog-close"]'))protectDismissal(e.nativeEvent)}}>
        <DialogTitle className="pr-6">{t('核对 {n} 个任务',{n:p.total})}</DialogTitle>
        <DialogDescription className="break-words">{p.channel} · {p.model}</DialogDescription>
        <div className="space-y-2 rounded-xl bg-muted p-3 text-sm">
          <b>{t('共 {total} 项 · 本次允许 {n} 项 · 其余 {rest} 项待确认',{total:p.total,n:p.allowed,rest:p.total-p.allowed})}</b>
          <p>{p.serial?t('单并发，上一轮成功后才提交下一轮。'):t('每项 {n} 张参考图，独立提交。',{n:p.refs})}</p>
          <p className="text-xs text-muted-foreground">{t('确认后才提交，平台可能按任务计费。')}</p>
        </div>
        {stale && <p role="alert">{t('草稿已变更，请返回重新核对。')}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={e=>{protectDismissal(e.nativeEvent);setReview(undefined)}}>{t('取消')}</Button>
          <Button type="button" disabled={!!stale||p.disabled||!!p.issue} onClick={e=>{
            if(!review||!sameIntent(review,p.intent()))return
            protectDismissal(e.nativeEvent)
            setReview(undefined)
            p.submit(false)
          }}>{t('确认提交 {n} 项',{n:p.allowed})}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
  return mount?createPortal(content,mount):null
}
