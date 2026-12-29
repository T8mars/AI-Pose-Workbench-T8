import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { passedVolumes,passedZip,type PassedFile } from '@/lib/passedPhotos'
import { activeSheets, bindReplies, deliveryScope, pageCode, proofPage, registerSheet, savedPages, sharePart, SHEET_SIZE,
  ReplyLineError, resolvePages, sampleReply, type PageReply, type Sheet } from '@/lib/shareCopies'

function download(blob:Blob,name:string){
  const url=URL.createObjectURL(blob),a=document.createElement('a')
  a.download=name;a.href=url
  try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),30_000)}
}
type Preview={pages:(PageReply&{url:string})[];total:number;unordered:boolean}
function problem(e:unknown){
  if(!(e instanceof ReplyLineError))return t('原图、权限、格式或回选编号无法核验。未改标记，不会改发原图。')
  const reason={
    id:t('多页请每行带完整单号。'),
    page:t('单号已过期、不可用或不在当前选择中。'),
    duplicate:t('同一页或同一张图不能选两次。'),
    codes:t('请检查编号是否缺失、超出范围或重复。'),
    booklet:t('请分开核对不同批次或旧版小样。'),
  }
  return t('第 {n} 行：',{n:e.line})+reason[e.issue]
}
export function ShareCopies({files,verify,close,scope,kind}:{
  files:readonly PassedFile[]; verify:(files:readonly PassedFile[])=>Promise<void>; close:()=>void; scope:string; kind:string
}){
  const [sheets,setSheets]=useState<Sheet[]>([])
  const [page,setPage]=useState(0)
  const [bookId]=useState(()=>crypto.randomUUID().replaceAll('-',''))
  const [cursor,setCursor]=useState(0)
  const [reply,setReply]=useState('')
  const [selected,setSelected]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [preview,setPreview]=useState<Preview>()
  const [part,setPart]=useState(0)
  const [sample,setSample]=useState('')
  const [manual,setManual]=useState(false)
  const [small,setSmall]=useState(false)
  const [cleanCursor,setCleanCursor]=useState(0)
  const lock=useRef(false)
  const live=useRef(true)
  const active=()=>live.current
  const pages=Math.ceil(files.length/SHEET_SIZE)
  const slice=files.slice(page*SHEET_SIZE,(page+1)*SHEET_SIZE)
  useLayoutEffect(()=>{live.current=true;return ()=>{live.current=false}},[])
  useEffect(()=>{
    let ready=true
    void activeSheets(files,kind).then(rows=>{if(ready)setSheets(rows)}).catch(()=>{if(ready)setError(t('无法读取本机选片单。'))})
    return ()=>{ready=false}
  },[files,kind])
  useEffect(()=>()=>{preview?.pages.forEach(p=>URL.revokeObjectURL(p.url))},[preview])
  const [replyVolumes,setReplyVolumes]=useState<number[]>([])
  async function run(task:()=>Promise<void>){
    if(lock.current)return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{await task()}catch(e){
      if(active()){setPreview(undefined);setError(problem(e))}
    }finally{lock.current=false;if(active())setBusy(false)}
  }
  async function clean(){
    const start=cursor>=files.length?0:cursor
    const batch=files.slice(start,start+24)
    await verify(batch)
    const {zip,count}=await sharePart(batch,active)
    await verify(batch.slice(0,count))
    if(!active())return
    download(zip,'T8-share-'+(start+1)+'-'+(start+count)+'-'+Date.now()+'.zip')
    setCursor(start+count)
    setNotice(t('已导出分享副本 {n}/{total} 张。',{n:start+count,total:files.length}))
  }
  async function issue(){
    await verify(slice)
    const group={id:bookId,scope:await deliveryScope(files,kind),page:page+1,total:pages}
    const result=await proofPage(slice,active,undefined,group)
    await verify(slice)
    if(!active())return
    await registerSheet(result.sheet,active)
    await verify(slice)
    if(!active())return
    setSheets(await activeSheets(files,kind))
    if(!active())return
    download(result.blob,'T8-'+result.sheet.id+'.jpg')
    setSelected('');setManual(false);setPreview(undefined);setReply('');setSample(sampleReply(result.sheet))
    setNotice(t('小样单号 {id}，回选时请核对。',{id:result.sheet.id}))
  }
  // Resolve every line before exposing even one image. Rebind to the live
  // permission scope both when previewing and at each explicit download.
  async function prepare(answers:readonly PageReply[]){
    const orderedSheets=answers.map(a=>a.sheet)
    await savedPages(orderedSheets)
    const work=await bindReplies(files,answers,kind)
    const originals=work.flatMap(a=>a.ordered)
    const check=async()=>{
      if(!active())throw Error()
      await verify(originals)
      await savedPages(orderedSheets)
      if(!active())throw Error()
    }
    await check()
    const multi=answers.length>1
    const picks=work.flatMap(({picks,indices,sheet})=>picks.map((file,i)=>({
      ...file,label:pageCode(sheet,indices[i],multi),
    })))
    return {work,picks,check,multi,tag:orderedSheets[0].id}
  }
  async function inspect(){
    setPreview(undefined)
    const answers=resolvePages(reply,sheets,manual?selected:'')
    if(!answers){
      setError(t('多个小样单可能有相同编号。请粘贴完整单号，或手动选单后再预览。'))
      return
    }
    const {work,picks,check,multi}=await prepare(answers)
    const blobs:Blob[]=[]
    for(const {sheet,indices,picks:selection} of work){
      const {blob}=await proofPage(selection,active,{id:sheet.id,indices},sheet.booklet)
      blobs.push(blob)
    }
    const volumes=passedVolumes(picks).map(v=>v.length)
    await check()
    if(!active())return
    setSelected(multi?'':answers[0].sheet.id)
    setCleanCursor(0);setPart(0);setReplyVolumes(volumes)
    setPreview({pages:answers.map((a,i)=>({...a,url:URL.createObjectURL(blobs[i])})),
      total:picks.length,unordered:answers.some(a=>a.reordered)})
  }
  async function cleanReply(){
    if(!preview)return
    const {picks,check,tag}=await prepare(preview.pages)
    const start=cleanCursor>=picks.length?0:cleanCursor
    const pending=picks.slice(start,start+24).map(file=>({...file,stem:file.label}))
    // Catch stale selections on *other* pages, even when this part is small.
    for(const file of picks)await file.read(active)
    const {zip,count}=await sharePart(pending,active,small?2048:undefined)
    for(const file of pending.slice(0,count))await file.read(active)
    await check()
    if(!active())return
    download(zip,'T8-share-'+tag+'-'+(start+1)+'-'+(start+count)+'.zip')
    setCleanCursor(start+count)
    setNotice(t('已导出分享副本 {n}/{total} 张。',{n:start+count,total:picks.length}))
  }
  async function confirm(){
    if(!preview)return
    const {picks,check,multi,tag}=await prepare(preview.pages)
    const chosen=passedVolumes(multi?picks.map(file=>({...file,stem:file.label+'-'+file.stem})):picks)[part]
    for(const file of picks)await file.read(active)
    const zip=await passedZip(chosen,active)
    for(const file of chosen)await file.read(active)
    await check()
    if(active())download(zip,'T8-selected-'+tag+'-'+(part+1)+'.zip')
  }
  return <Dialog open onOpenChange={show=>{if(!show)close()}}>
    <DialogContent className="max-h-[92dvh] min-w-0 grid-cols-1 overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t('分享与回选')} · {files.length}</DialogTitle>
        <DialogDescription>{scope} · {t('仅在本机处理。保留原件，不上传，不改通过标记。')}</DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <section className="space-y-2">
          <h3 className="font-semibold">{t('分享副本')}</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">{t('PNG、JPEG、WebP 按像素重编码为静态 PNG。去除源文件备注和 EXIF，保留画面中的人脸、文字和水印。颜色和体积可能变化，动图只取一帧。')}</p>
          <p className="text-xs text-muted-foreground">{t('单图最多 8192 像素边长、2400 万像素、100 MiB。每包最多 24 张或约 160 MiB，分包手动下载。')}</p>
          <Button size="sm" onClick={()=>void run(clean)}>{cursor>0&&cursor<files.length?t('继续下载 · 余 {n} 张',{n:files.length-cursor}):t('下载分享副本')}</Button>
        </section>
        <section className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">{t('编号小样')}</h3>
          <p className="text-xs text-muted-foreground">{t('每页独立单号，最多 12 张。请对方回传单号和编号。此设备保留最近 32 张选片单，7 天内可用，须保留对应原图及选择。')}</p>
          {pages>1&&<p className="text-xs">{t('需要合并回选？请在本次窗口内依次下载各页小样。')}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={t('小样页')} value={page} className="rounded border bg-background p-1 text-xs" onChange={e=>setPage(Number(e.target.value))}>
              {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages} · {i*SHEET_SIZE+1}–{Math.min((i+1)*SHEET_SIZE,files.length)}</option>)}
            </select>
            <Button size="sm" variant="outline" onClick={()=>void run(issue)}>{t('下载编号小样')}</Button>
          </div>
          {sample&&<div className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-2 text-xs">
            <code className="select-all">{sample}</code>
            <Button size="sm" className="ml-auto" variant="outline" onClick={async()=>{
              try{await navigator.clipboard.writeText(sample);setNotice(t('已复制回传示例，请对方把编号换成自己的选择。'))}
              catch{setError(t('未能复制，请手动选择信息。'))}
            }}>{t('复制回传示例')}</Button>
          </div>}
        </section>
        <section className="grid min-w-0 gap-2 border-t pt-3">
          <h3 className="font-semibold">{t('按编号回选')}</h3>
          <select aria-label={t('本机选片单')} value={selected} className="min-w-0 max-w-full rounded border bg-background p-2 text-xs"
            onChange={e=>{setSelected(e.target.value);setManual(!!e.target.value);setPreview(undefined);setError('');setNotice('')}}>
            <option value="">{t('自动识别单号，也可手动选单')}</option>
            {sheets.map(s=><option key={s.id} value={s.id}>{s.id} {s.booklet?'P'+s.booklet.page:''} · {s.rows.length} · {new Date(s.created).toLocaleString()}</option>)}
          </select>
          <p className="text-xs text-muted-foreground">{t('同次交付可粘贴多页，每行一页，单号在前。')}</p>
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <textarea aria-label={t('回选编号')} className="min-w-0 flex-auto resize-y rounded-md border bg-background p-2 text-sm" rows={3}
              placeholder={t('粘贴单号和编号，如 S-012345ABCD C02 C07')} value={reply}
              onChange={e=>{
                const raw=e.target.value
                setReply(raw);setPreview(undefined);setError('');setNotice('')
                if(!manual||/^S-/i.test(raw.normalize('NFKC').trim())||raw.trim().includes('\n')){
                  setManual(false)
                  setSelected(raw.trim().includes('\n')?'':sheets.find(s=>raw.normalize('NFKC').trim().toUpperCase().startsWith(s.id))?.id??'')
                }
              }}/>
            <Button size="sm" variant="secondary" disabled={!reply.trim()} onClick={()=>void run(inspect)}>{t('预览回选')}</Button>
          </div>
          {preview&&<>
            {preview.unordered&&<span role="status" className="text-xs">{t('编号乱序，已按小样顺序排列，请核对。')}</span>}
            {preview.pages.length>1&&<b className="text-sm">{t('共 {pages} 页 · 选中 {n} 张',{pages:preview.pages.length,n:preview.total})}</b>}
            {preview.pages.map(({sheet,url,indices})=>{
              const labels=indices.map(i=>pageCode(sheet,i,preview.pages.length>1))
              return <figure key={sheet.id} className="grid min-w-0 gap-1 rounded-lg border p-2">
                <img src={url} loading="lazy" alt={labels.join(' ')} className="mx-auto max-h-[38vh] max-w-full object-contain"/>
                <figcaption className="break-words text-xs">{sheet.id} · <b>{labels.join(' · ')}</b></figcaption>
              </figure>
            })}
            <p className="text-xs text-muted-foreground">{t('仅导出回选编号。移除文件元数据，画面里的文字和水印仍会保留。')}</p>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={small} onChange={e=>{setSmall(e.target.checked);setCleanCursor(0)}}/>{t('长边最多 2048 像素，不放大小图')}</label>
            <Button size="sm" onClick={()=>void run(cleanReply)}>{cleanCursor&&cleanCursor<preview.total?
              t('继续下载 · 余 {n} 张',{n:preview.total-cleanCursor}):t('下载回选分享副本')}</Button>
            {replyVolumes.length>1&&<select className="rounded border bg-background p-2" aria-label={t('分包')} value={part} onChange={e=>setPart(Number(e.target.value))}>
              {replyVolumes.map((n,i)=><option key={i} value={i}>{i+1}/{replyVolumes.length} · {n}</option>)}
            </select>}
            <p className="text-xs text-muted-foreground">{t('以下为原图，可能包含原始元数据。下载前请确认。')}</p>
            <Button size="sm" variant="outline" onClick={()=>void run(confirm)}>{t('确认下载回选原图')}</Button>
          </>}
        </section>
      </fieldset>
      {(busy||notice)&&<p role="status" className="text-sm">{busy?t('核对中…'):notice}</p>}
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>
}
