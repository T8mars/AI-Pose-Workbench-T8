import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { passedVolumes,passedZip,type PassedFile } from '@/lib/passedPhotos'
import { activeSheets, code, codes, matchingFiles, proofPage, registerSheet, savedSheet, sharePart, SHEET_SIZE,
  verifiedPicks, type Sheet } from '@/lib/shareCopies'

function download(blob:Blob,name:string){
  const url=URL.createObjectURL(blob),a=document.createElement('a')
  a.download=name;a.href=url
  try{a.click()}finally{setTimeout(()=>URL.revokeObjectURL(url),30_000)}
}
type Preview={url:string; indices:number[]; sheet:Sheet; unordered:boolean}
export function ShareCopies({files,verify,close,scope}:{
  files:readonly PassedFile[]; verify:(files:readonly PassedFile[])=>Promise<void>; close:()=>void; scope:string
}){
  const [sheets,setSheets]=useState<Sheet[]>([])
  const [page,setPage]=useState(0)
  const [cursor,setCursor]=useState(0)
  const [reply,setReply]=useState('')
  const [selected,setSelected]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [preview,setPreview]=useState<Preview>()
  const [part,setPart]=useState(0)
  const lock=useRef(false)
  const live=useRef(true)
  const active=()=>live.current
  const sheet=sheets.find(s=>s.id===selected)
  const pages=Math.ceil(files.length/SHEET_SIZE)
  const slice=files.slice(page*SHEET_SIZE,(page+1)*SHEET_SIZE)
  useLayoutEffect(()=>{live.current=true;return ()=>{live.current=false}},[])
  useEffect(()=>{
    let ready=true
    void activeSheets(files).then(rows=>{if(ready)setSheets(rows)}).catch(()=>{if(ready)setError(t('无法读取本机选片单。'))})
    return ()=>{ready=false}
  },[files])
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url)},[preview])
  const [replyVolumes,setReplyVolumes]=useState<number[]>([])
  async function run(task:()=>Promise<void>){
    if(lock.current)return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{await task()}catch{
      if(active()){setPreview(undefined);setError(t('原图、权限、格式或回选编号无法核验。未改标记，不会改发原图。'))}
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
    const result=await proofPage(slice,active)
    await verify(slice)
    if(!active())return
    await registerSheet(result.sheet,active)
    await verify(slice)
    if(!active())return
    setSheets(await activeSheets(files))
    if(!active())return
    download(result.blob,'T8-'+result.sheet.id+'.jpg')
    setSelected('');setPreview(undefined);setReply('')
    setNotice(t('小样单号 {id}，回选时请核对。',{id:result.sheet.id}))
  }
  async function inspect(){
    if(!sheet)return
    setPreview(undefined)
    const {indices,reordered}=codes(reply,sheet)
    const ordered=await matchingFiles(files,sheet)
    const picks=verifiedPicks(sheet,ordered,indices)
    await savedSheet(sheet)
    await verify(ordered)
    const {blob}=await proofPage(picks,active,{id:sheet.id,indices})
    await verify(ordered)
    if(!active())return
    setPart(0);setReplyVolumes(passedVolumes(picks).map(v=>v.length))
    setPreview({url:URL.createObjectURL(blob),indices,sheet,unordered:reordered})
  }
  async function confirm(){
    if(!preview||preview.sheet.id!==selected)return
    await savedSheet(preview.sheet)
    const ordered=await matchingFiles(files,preview.sheet)
    const picks=verifiedPicks(preview.sheet,ordered,preview.indices)
    const chosen=passedVolumes(picks)[part]
    await verify(ordered)
    const zip=await passedZip(chosen,active)
    await verify(ordered)
    await savedSheet(preview.sheet)
    if(active())download(zip,'T8-selected-'+preview.sheet.id+'-'+(part+1)+'.zip')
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
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label={t('小样页')} value={page} className="rounded border bg-background p-1 text-xs" onChange={e=>setPage(Number(e.target.value))}>
              {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages} · {i*SHEET_SIZE+1}–{Math.min((i+1)*SHEET_SIZE,files.length)}</option>)}
            </select>
            <Button size="sm" variant="outline" onClick={()=>void run(issue)}>{t('下载编号小样')}</Button>
          </div>
        </section>
        <section className="grid min-w-0 gap-2 border-t pt-3">
          <h3 className="font-semibold">{t('按编号回选')}</h3>
          <select aria-label={t('本机选片单')} value={selected} className="min-w-0 max-w-full rounded border bg-background p-2 text-xs"
            onChange={e=>{setSelected(e.target.value);setReply('');setPreview(undefined);setError('')}}>
            <option value="">{t('先核对单号，再选本机选片单')}</option>
            {sheets.map(s=><option key={s.id} value={s.id}>{s.id} · {s.rows.length} · {new Date(s.created).toLocaleString()}</option>)}
          </select>
          <div className="flex flex-wrap gap-2">
            <input aria-label={t('回选编号')} className="min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" disabled={!sheet} maxLength={180}
              placeholder="C02 C07 C10" value={reply} onChange={e=>{setReply(e.target.value);setPreview(undefined);setError('')}}/>
            <Button size="sm" variant="secondary" disabled={!sheet||!reply.trim()} onClick={()=>void run(inspect)}>{t('预览回选')}</Button>
          </div>
          {preview&&<>
            {preview.unordered&&<span role="status" className="text-xs">{t('编号乱序，已按小样顺序排列，请核对。')}</span>}
            <img src={preview.url} alt={preview.indices.map(code).join(' ')} className="mx-auto max-h-[38vh] max-w-full object-contain"/>
            <p className="break-all text-sm font-semibold">{preview.indices.map(code).join(' · ')}</p>
            {replyVolumes.length>1&&<select className="rounded border bg-background p-2" aria-label={t('分包')} value={part} onChange={e=>setPart(Number(e.target.value))}>
              {replyVolumes.map((n,i)=><option key={i} value={i}>{i+1}/{replyVolumes.length} · {n}</option>)}
            </select>}
            <p className="text-xs text-muted-foreground">{t('以下为原图，可能包含原始元数据。下载前请确认。')}</p>
            <Button size="sm" onClick={()=>void run(confirm)}>{t('确认下载回选原图')}</Button>
          </>}
        </section>
      </fieldset>
      {(busy||notice)&&<p role="status" className="text-sm">{busy?t('核对中…'):notice}</p>}
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>
}
