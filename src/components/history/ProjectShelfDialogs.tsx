import { useEffect,useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ExportWorkPackButton } from './WorkPackDialogs'
import { attachProjectHistory,createProject,detachProjectWork,readCleanup,readGallery,readProjectWork,type CleanupPreview } from '@/lib/projectStorage'
import { entryIsPrivate,PROJECT_GALLERY_CHANNEL,PROJECT_NAME_LIMIT,projectSourceKey,type ProjectAsset,type ProjectIndex } from '@/lib/projectGallery'
import { useStudio } from '@/store/studioStore'
import { toast } from '@/lib/notifications'
import { t } from '@/i18n'

import { attachFolderPhoto, type FolderOrigin } from '@/lib/folderBridge'

export type ShelfRequest={mode:'folder'; source:FolderOrigin}|{mode:'shelf'|'clean'}|{mode:'add';historyId:string}
const format=(n:number)=>new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(n/(n>=1024*1024?1024*1024:1024))+
  (n>=1024*1024?' MiB':' KiB')
function dayMatches(at:number,day:string){
  if(!day)return true
  const start=new Date(day+'T00:00:00')
  const stop=new Date(start)
  stop.setDate(start.getDate()+1)
  return at>=start.getTime()&&at<stop.getTime()
}

export function ProjectShelfDialogs({request,onClose}:{request:ShelfRequest;onClose:()=>void}) {
  const {apiConfig,history,safeMode,privacyReady,privacyMarks,restoreProjectDraft,cleanTemporaryHistory}=useStudio()
  const navigate=useNavigate()
  const [index,setIndex]=useState<ProjectIndex|null>(null)
  const [projectId,setProjectId]=useState('')
  const [name,setName]=useState('')
  const [search,setSearch]=useState('')
  const [day,setDay]=useState('')
  const [selected,setSelected]=useState<ProjectAsset|null>(null)
  const [restoreId,setRestoreId]=useState<string>()
  const [loadingAsset,setLoadingAsset]=useState(false)
  const [preview,setPreview]=useState<CleanupPreview|null>(null)
  const [checked,setChecked]=useState<string[]>([])
  const [confirm,setConfirm]=useState(false)
  const [storage,setStorage]=useState<StorageEstimate>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [cleaned,setCleaned]=useState<number>()
  const clean=request.mode==='clean'
  const add=request.mode==='add'||request.mode==='folder'
  const nameLength=Array.from(name.trim().normalize('NFKC')).length
  const tooLong=nameLength>PROJECT_NAME_LIMIT

  const fail=(e:unknown)=>setError(t(e instanceof Error?e.message:'项目操作失败。'))

  function selectProject(id:string) {
    setProjectId(id)
    setSelected(null)
    setRestoreId(undefined)
    setSearch('')
    setDay('')
    setError('')
  }

  useEffect(()=>{
    let mounted=true
    const refresh=async()=>{
      try{
        if(clean){
          const local=await readCleanup(safeMode)
          const space=await navigator.storage?.estimate?.().catch(()=>undefined)
          if(mounted){setPreview(local);setStorage(space)}
        } else {
          const list=await readGallery()
          if(mounted)setIndex(previous=>previous&&previous.revision>list.revision?previous:list)
        }
      } catch(e){if(mounted)fail(e)}
    }
    void refresh()
    const bus=typeof BroadcastChannel==='undefined'||clean?undefined:new BroadcastChannel(PROJECT_GALLERY_CHANNEL)
    if(bus)bus.onmessage=()=>void refresh()
    return()=>{mounted=false;bus?.close()}
  },[clean,safeMode])

  async function operation(run:()=>Promise<void>){
    if(busy||!privacyReady)return
    setBusy(true);setError('')
    try{await run()}catch(e){fail(e)}finally{setBusy(false)}
  }

  const chosen=index?.projects.find(p=>p.id===projectId)||index?.projects[0]
  const source=request.mode==='folder'?{id:request.source.proof.id,createdAt:request.source.batch.createdAt}
    :request.mode==='add'?history.find(row=>row.id===request.historyId):undefined
  const sourceKey=source&&projectSourceKey(source.id)
  const query=search.trim().normalize('NFKC').toLowerCase()
  const visiblePicks=chosen?.picks.flatMap(pick=>{
    const asset=index?.assets.find(entry=>entry.id===pick.assetId)
    if(!asset||!privacyReady||(safeMode&&entryIsPrivate(asset,privacyMarks)))return []
    return [{...pick,asset}]
  })||[]
  const alreadyAdded=source&&visiblePicks.some(({asset})=>asset.source===sourceKey&&asset.sourceDate===source.createdAt&&(request.mode!=='folder'||asset.folderDigest===request.source.proof.sha))
  const titles=new Map<string,number>()
  for(const {asset} of visiblePicks)titles.set(asset.title,(titles.get(asset.title)||0)+1)
  const allowedPicks=visiblePicks.flatMap((pick,position)=>{
    const title=pick.asset.title
    const label=(titles.get(title)||0)>1?title+' #'+(position+1):title
    return dayMatches(pick.addedAt,day)&&label.normalize('NFKC').toLowerCase().includes(query)?[{...pick,label}]:[]
  })
  const viewable=selected && privacyReady && allowedPicks.some(x=>x.asset.id===selected.entry.id)
    && (!safeMode||!entryIsPrivate(selected.entry,privacyMarks)) ? selected:null
  const total=preview?.rows.filter(x=>checked.includes(x.id)).reduce((n,x)=>n+x.bytes,0)||0
  const connectionValues=Object.values(apiConfig.providers).flatMap(endpoint=>[endpoint.baseUrl,endpoint.apiKey]).filter(Boolean)

  async function reloadCleanup(){
    const plan=await readCleanup(safeMode)
    setPreview(plan);setChecked([]);setConfirm(false)
    setStorage(await navigator.storage?.estimate?.().catch(()=>undefined))
  }

  return <Dialog open onOpenChange={open=>{if(!open&&!busy)onClose()}}>
    <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{t(clean?'存储与清理预览':add?'把成片加入项目':'项目成片架')}</DialogTitle>
        <DialogDescription>{t(clean?'仅可清理选中的临时历史，不触碰项目选片、已保留项或仍被引用的版本。':
          '项目选片单独保存在本机，不受临时历史上限影响；不会保存连接地址或密钥。')}</DialogDescription>
      </DialogHeader>
      {error&&<p role="alert" className="break-words text-sm text-destructive">{error}</p>}
      {request.mode==='folder'&&<p className="text-xs text-muted-foreground">{t('从目录核验并单独保存这张图的本机副本，不还原配方，不写回历史。')}</p>}
      {clean? <>
        {cleaned!==undefined&&<p role="status" className="text-sm">{t('本次清理 {n} 条临时记录。',{n:cleaned})}</p>}
        {preview&&<div className="space-y-2">
          <p className="text-sm">{t('临时历史记录约 {size}；项目成片约 {projects}。',{size:format(preview.historyBytes),projects:format(preview.projectBytes)})}</p>
          {typeof storage?.usage==='number'&&<p className="text-xs text-muted-foreground">{t('浏览器报告本站总占用约 {size}；此数值不等于可释放空间。',{size:format(storage.usage)})}</p>}
          <p className="text-xs text-muted-foreground">{t('有 {n} 条历史受保护。以下大小为记录负载估算，不保证等量磁盘回收。',{n:preview.protectedCount})}</p>
          {!confirm&&<div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={()=>void operation(reloadCleanup)}>{t('重新预览')}</Button>
            <Button size="sm" variant="outline" disabled={busy||!preview.rows.length} onClick={()=>setChecked(preview.rows.map(x=>x.id))}>{t('全选可清记录')}</Button>
          </div>}
          <ul className="max-h-[38dvh] overflow-auto divide-y">
            {preview.rows.filter(x=>!confirm||checked.includes(x.id)).map(row=><li key={row.id} className="py-2 text-xs">
              <label className="flex items-start gap-2 break-words">
                <input type="checkbox" aria-label={t('选择清理：{name}',{name:row.title})} checked={checked.includes(row.id)} disabled={confirm||busy}
                  onChange={e=>setChecked(current=>e.target.checked?[...current,row.id]:current.filter(id=>id!==row.id))} />
                <span>{row.title} · {new Date(row.createdAt).toLocaleDateString()} · {format(row.bytes)}</span>
              </label>
            </li>)}
          </ul>
          {!preview.rows.length&&<p className="text-sm text-muted-foreground">{t('没有可清理的临时记录。')}</p>}
          {checked.length>0&&<p className="text-sm">{t('已选 {n} 条，记录负载约 {size}。',{n:checked.length,size:format(total)})}</p>}
          <div className="flex flex-wrap gap-2">
            {confirm?<>
              <Button size="sm" variant="outline" disabled={busy} onClick={()=>setConfirm(false)}>{t('返回选择')}</Button>
              <Button size="sm" variant="destructive" disabled={busy||!checked.length} onClick={()=>void operation(async()=>{
                await cleanTemporaryHistory(preview,checked)
                setCleaned(checked.length)
                await reloadCleanup()
              })}>{t('确认清理选中记录')}</Button>
              {error&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void operation(reloadCleanup)}>{t('重新预览')}</Button>}
            </>:<Button size="sm" variant="outline" disabled={!checked.length||busy} onClick={()=>setConfirm(true)}>{t('查看清理确认')}</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>{t('关闭')}</Button>
          </div>
        </div>}
      </>: <>
        {index&&<>
          <form className="flex items-end gap-2" onSubmit={event=>{event.preventDefault();void operation(async()=>{
            const id=await createProject(name,connectionValues)
            setIndex(await readGallery());selectProject(id);setName('')
          })}}>
            <label className="min-w-0 flex-1 space-y-1 text-sm">
              <span>{t('项目名称')} · {nameLength}/{PROJECT_NAME_LIMIT}</span>
              <Input aria-label={t('项目名称')} aria-invalid={tooLong} value={name} maxLength={PROJECT_NAME_LIMIT*2}
                disabled={busy} onChange={e=>{setName(e.target.value);setError('')}} />
            </label>
            <Button type="submit" size="sm" disabled={busy||!privacyReady||!nameLength||tooLong}>{t('新建项目')}</Button>
          </form>
          {tooLong&&<p role="alert" className="text-sm text-destructive">{t('项目名称须为 1–40 字，不包含连接地址或凭据。')}</p>}
          {chosen&&<label className="space-y-1 text-sm"><span>{t('选择项目')}</span>
            <select aria-label={t('选择项目')} className="block w-full rounded border bg-background p-2" disabled={busy} value={chosen.id}
              onChange={e=>selectProject(e.target.value)}>
              {index.projects.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>}
          {add?<Button type="button" size="sm" disabled={!chosen||busy||!privacyReady||alreadyAdded} onClick={()=>void operation(async()=>{
            if(request.mode==='folder')await attachFolderPhoto(chosen!.id,request.source)
            else await attachProjectHistory(chosen!.id,request.historyId,safeMode,connectionValues)
            toast.success(t('成片已加入本机项目'))
            onClose()
          })}>{alreadyAdded?t('成片已加入本机项目'):t('保存此成片')}</Button>:chosen&&<>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input type="search" value={search} aria-label={t('搜索项目选片')} placeholder={t('搜索项目选片')} onChange={e=>{setSearch(e.target.value);setRestoreId(undefined)}} />
              <label className="flex items-center gap-2 text-xs"><span className="shrink-0">{t('加入日期')}</span><Input type="date" value={day} aria-label={t('加入日期')} onChange={e=>{setDay(e.target.value);setRestoreId(undefined)}} /></label>
            </div>
            {!allowedPicks.length&&<p className="text-sm text-muted-foreground">{t('没有可显示的项目选片。')}</p>}
            <ul className="max-h-40 divide-y overflow-auto">
              {allowedPicks.map(({asset,addedAt,label})=><li key={asset.id}>
                <Button type="button" variant="ghost" size="sm" className="w-full min-w-0 justify-start aria-pressed:bg-muted" disabled={busy||loadingAsset}
                  aria-pressed={viewable?.entry.id===asset.id} title={label}
                  aria-label={t('查看项目选片：{name}',{name:label})} onClick={()=>void operation(async()=>{
                    setLoadingAsset(true);setRestoreId(undefined);setSelected(null)
                    try{setSelected(await readProjectWork(chosen.id,asset.id,safeMode))}finally{setLoadingAsset(false)}
                  })}><span className="min-w-0 truncate">{asset.title}</span>{label.slice(asset.title.length)} · {new Date(addedAt).toLocaleDateString()} · {format(asset.bytes)}</Button>
              </li>)}
            </ul>
            {viewable&&<div className="space-y-2 rounded border p-2">
              <img src={viewable.output.imageUrl} alt={viewable.entry.title} className="mx-auto max-h-64 max-w-full object-contain" />
              <p className="text-xs text-muted-foreground">{viewable.entry.width}×{viewable.entry.height} · {t(viewable.draft?'已保存可恢复的配方':'仅保留成片与可用参考')}</p>
              <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="outline" asChild><a href={viewable.output.imageUrl} download="t8-project-image.png">{t('下载图片')}</a></Button>
                <ExportWorkPackButton item={viewable.output} />
                {viewable.draft && restoreId!==viewable.entry.id && <Button size="sm" disabled={busy}
                  onClick={()=>setRestoreId(viewable.entry.id)}>{t('恢复项目配方')}</Button>}
                <Button size="sm" variant="ghost" disabled={busy} onClick={()=>{
                  if(!window.confirm(t('移出此项目？其他项目的选片与历史记录不会删除。')))return
                  void operation(async()=>{
                    await detachProjectWork(chosen.id,viewable.entry.id,safeMode)
                    setSelected(null);setIndex(await readGallery())
                  })
                }}>{t('移出此项目')}</Button>
              </div>
              {viewable.draft && restoreId===viewable.entry.id && <div className="space-y-2 rounded-lg bg-muted p-3 text-sm">
                <p>{t('将替换当前参考图、提示词、渠道、模型和生图参数；不会改变密钥或提交生成。')}</p>
                <p className="wrap-anywhere text-xs">{viewable.entry.title} · {viewable.output.model}</p>
                <p className="line-clamp-3 whitespace-pre-wrap wrap-anywhere text-xs text-muted-foreground">{viewable.draft.prompt || t('空提示词')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={()=>setRestoreId(undefined)}>{t('取消')}</Button>
                  <Button size="sm" disabled={busy} onClick={()=>void operation(async()=>{
                    await restoreProjectDraft(chosen.id,viewable.entry.id)
                    onClose()
                    await navigate({to:'/studio'})
                    toast.success(t('项目配方已恢复；未提交生成。'))
                  })}>{t('确认恢复整套草稿')}</Button>
                </div>
              </div>}
            </div>}
          </>}
        </>}
      </>}
    </DialogContent>
  </Dialog>
}
