import { useMemo,useRef,useState } from 'react'
import { useStudio } from '@/store/studioStore'
import { Dialog,DialogContent,DialogTitle,DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { t,useLang } from '@/i18n'
import { galleryMatcher } from '@/lib/gallerySearch'
import { itemKey,photoTitle,type PhotoRow } from '@/lib/photoPlan'
import { shootLinks,trialResults } from '@/lib/shootLinks'
import { applyWinner,fittingKey,fittingOptions,fittingRows,type FittingContext } from '@/lib/wardrobeTrial'
import type { CostumeItem } from '@/types/gallery'
import { cn } from '@/lib/utils'
import { PROVIDER_META } from '@/services/aiGenerator'
import { CellResult } from './TrialGrid'
import { Mini } from './PhotoRange'

type Props={
  context:FittingContext;close:()=>void;apply:(rows:PhotoRow[])=>void;cost:string;disabled:boolean
  submit:(id:string,rows:ReturnType<typeof fittingRows>,serial:boolean,hold:boolean)=>Promise<void>
}
export function WardrobeTrial({context,close,apply,submit,cost,disabled}:Props){
  const {seedanceBatch:queue,history,privacyReady,privacyMarks,safeMode}=useStudio()
  const {index,pool,rows,config,opts,custom}=context
  const [prefix]=useState(()=>fittingKey(context))
  const [showNew,setNew]=useState(false)
  const [requested,setRequested]=useState('')
  const last=queue.batches.filter(b=>b.director?.shoot?.planId.startsWith(prefix)).sort((a,b)=>b.createdAt-a.createdAt)[0]
  const id=requested||(!showNew&&last?.director?.shoot?.planId)||''
  const links=useMemo(()=>id&&privacyReady?shootLinks(id,queue.batches,queue.shoots):undefined,[id,queue.batches,queue.shoots,privacyReady])
  const count=links?.size??0
  const shots=useMemo(()=>trialResults(count>=2&&count<=4?links:undefined,history,privacyMarks,safeMode,count>4?0:count),
    [links,count,history,privacyMarks,safeMode])
  const [selected,setSelected]=useState(()=>pool.filter((x):x is CostumeItem=>!!x&&itemKey(x)===itemKey(rows[index].recipe.costume)).slice(0,1))
  const [query,search]=useState('')
  const [limit,setLimit]=useState(24)
  const [serial,setSerial]=useState(true)
  const [error,setError]=useState('')
  const [confirm,setConfirm]=useState(false)
  const [busy,setBusy]=useState(false)
  const sending=useRef(false)
  const lang=useLang()
  const options=useMemo(()=>fittingOptions({rows,index,opts,base:context.base,pool}),[rows,index,opts,context.base,pool])
  const list=options.filter(galleryMatcher(query,lang))
  const changed=prefix!==fittingKey(context)||!privacyReady||selected.some(x=>!options.includes(x))
  const preview=useMemo(()=>{
    if(!confirm||selected.length<2||changed)return {review:[],issue:''}
    try{return {review:fittingRows(context,prefix,selected),issue:''}}
    catch(e){return {review:[],issue:e instanceof Error?e.message:'请重新选择。'}}
  },[confirm,changed,context,prefix,selected])
  const {review,issue}=preview
  const amount=Number(cost)*selected.length
  const invalid=!!cost.trim()&&(amount<0||!Number.isFinite(amount))
  function toggle(x:CostumeItem){
    setError('')
    if(selected.includes(x)){setSelected(selected.filter(c=>c!==x));return}
    try{
      applyWinner(context,prefix,x)
      if(selected.length<4)setSelected([...selected,x])
    }catch(e){setError(e instanceof Error?e.message:t('请重新选择。'))}
  }
  async function send(hold:boolean){
    if(sending.current||changed||disabled||!review.length||!!id)return
    sending.current=true;setBusy(true);setError('')
    try{
      const trialId=prefix+crypto.randomUUID()
      await submit(trialId,review,serial,hold)
      setRequested(trialId);setConfirm(false)
    }catch(e){setError(e instanceof Error?e.message:t('未提交，请检查设置。'))}
    finally{setBusy(false);sending.current=false}
  }
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)close()}}>
    <DialogContent className="flex max-h-[92dvh] min-w-0 flex-col gap-3 sm:max-w-2xl">
      <DialogTitle>{t('一镜试衣 · 第 {n} 轮',{n:index+1})}</DialogTitle>
      <DialogDescription>{id?t('按任务回执显示成片。只带回服装，不再生成。'):t('点选 2–4 套，每套 1 张。保持原镜头设置，实际成片可能有差异。')}</DialogDescription>
      {error&&<div role="alert" className="text-sm text-destructive">{error}</div>}
      {changed?<div role="alert">{t('原镜头或服装已变化，未替换。')}</div>:id?<div className="min-h-0 overflow-y-auto">
        {(!links||count<2||count>4)?<p role="status">{t('请在批次中核对试衣任务。')}</p>:
          <div className="grid grid-cols-2 gap-2">{[...links.values()].sort((a,b)=>a.round-b.round).map(({round,job,batch})=>{
            const result=shots[round-1]
            const saved=(job.variant?.snapshot??batch.snapshot)?.recipe.costume
            const item=saved&&pool.find(x=>x&&itemKey(x)===itemKey(saved))
            const visible=result?.length===1&&result[0].label!=='已隐藏'&&item
            return <div key={job.id} className="flex min-w-0 flex-col gap-1 rounded-xl border p-2 text-xs">
              <b className="truncate">{'ABCD'[round-1]} · {visible?photoTitle(item):t('不可用')}</b>
              {result&&<CellResult items={result} id={'ABCD'[round-1]}/>}
              {visible&&result[0].url&&job.status==='done'&&<Button size="sm" variant="outline" onClick={()=>{
                try{apply(applyWinner(context,prefix,item))}catch(e){setError(e instanceof Error?e.message:t('请重新选择。'))}
              }}>{itemKey(item)===itemKey(rows[index].recipe.costume)?t('保留原装'):t('用这套')}</Button>}
            </div>
          })}</div>}
        <div className="mt-3 flex gap-2"><Button variant="outline" onClick={()=>{setNew(true);setRequested('');setError('')}}>{t('另试一组')}</Button>
          <Button className="ml-auto" onClick={close}>{t('返回计划')}</Button></div>
      </div>:<>
        <div className="flex shrink-0 flex-wrap gap-2">
          {selected.map((x,i)=><button key={itemKey(x)} className="flex min-w-0 max-w-[45%] items-center gap-1 rounded-lg bg-muted p-1 text-xs" disabled={confirm}
            onClick={()=>toggle(x)} title={photoTitle(x)}><b>{'ABCD'[i]}</b><Mini item={x} className="h-10 w-8 shrink-0 rounded"/>
            <span className="truncate">{photoTitle(x)}</span>{!confirm&&' ×'}</button>)}
        </div>
        {issue&&<p role="alert" className="text-sm text-destructive">{t(issue)}</p>}
        {confirm?<div className="space-y-2 overflow-y-auto text-sm">
          <b>{PROVIDER_META[config.activeProvider].name} · {t('{n} 套，共 {n} 张',{n:selected.length})}</b>
          <p>{cost.trim()&&!invalid?t('所选整单预计 {value}（按填写单价）',{value:amount.toFixed(2)}):t('提交可能产生费用，以渠道实际计费为准。')}</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={serial} disabled={busy} onChange={e=>setSerial(e.target.checked)}/>{t('顺序执行')}</label>
          {!!custom&&!opts.rebuild&&<p className="text-amber-700">{t('手写词可能指定了衣服，请先检查提示词。')}</p>}
          {review.map((r,i)=><details key={i} className="text-xs">
            <summary className="cursor-pointer">{'ABCD'[i]} · {photoTitle(r.recipe.costume)} · {t('提示词')}</summary>
            <p className="whitespace-pre-wrap break-words">{r.prompt}</p>
          </details>)}
        </div>:<>
          <Input value={query} aria-label={t('搜索试衣服装')} placeholder={t('在本轮可用服装中搜索')} onChange={e=>{search(e.target.value);setLimit(24)}}/>
          <div className="grid min-h-0 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">
            {options.length<2?<p className="col-span-full text-sm">{t('其他服装已占用或不在范围内。请扩大服装范围，或减少计划轮数。')}</p>:
              !list.length&&<p className="col-span-full text-sm">{t('没有找到匹配的素材')}</p>}
            {list.slice(0,limit).map(x=><button type="button" key={itemKey(x)} aria-pressed={selected.includes(x)} disabled={selected.length===4&&!selected.includes(x)}
              className={cn('flex min-w-0 flex-col gap-1 rounded-lg border p-1 text-left text-xs disabled:opacity-50',selected.includes(x)&&'border-teal-700 bg-teal-700/10')} onClick={()=>toggle(x)}>
              <Mini item={x} className="aspect-[3/4] w-full rounded-md"/><span className="line-clamp-2 break-words">{selected.includes(x)&&'✓ '}{photoTitle(x)}</span>
            </button>)}
            {limit<list.length&&<Button className="col-span-full" variant="outline" onClick={()=>setLimit(limit+24)}>{t('加载更多')}</Button>}
          </div>
        </>}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-2">
          {confirm?<><Button variant="ghost" disabled={busy} onClick={()=>{setConfirm(false);setError('')}}>{t('返回检查')}</Button>
            <Button variant="outline" disabled={busy||disabled||!review.length} onClick={()=>void send(true)}>{t('保存为待提交')}</Button>
            <Button disabled={busy||invalid||disabled||!review.length||queue.submissionPaused} onClick={()=>void send(false)}>{t('确认试拍 {n} 张',{n:selected.length})}</Button></>:
            <><p className="mr-auto text-xs">{t('已选 {n}/4',{n:selected.length})}</p>
              <Button variant="ghost" onClick={close}>{t('取消')}</Button>
              <Button disabled={selected.length<2} onClick={()=>{setError('');setConfirm(true)}}>{t('检查试衣')}</Button></>}
        </div>
      </>}
    </DialogContent>
  </Dialog>
}
