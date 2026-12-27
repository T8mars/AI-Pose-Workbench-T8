import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { UserRoundCogIcon, UploadIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogTitle, DialogDescription, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { t, useLang } from '@/i18n'
import { toast } from '@/lib/notifications'
import { assetIsPrivate } from '@/lib/manualPrivacy'
import { asSettingPortrait, cachedSettingIds, CHAR_HOME, clearSettingCache, loadSettingIndex, restrictedCharacter, settingId, settingImage, type CharacterRow } from '@/lib/characterCatalog'
import { surveyText as tr } from '@/lib/photoSurveyLabels'
import { searchTerms } from '@/lib/gallerySearch'
import { useStudio } from '@/store/studioStore'

const PAGE = 18

type SheetState = { url:string; blob:Blob; loaded:boolean } | 'loading' | 'failed'

function SheetImage({ row, online, full=false, children }: {
  row:CharacterRow
  online:boolean
  full?:boolean
  children?:(preview:Blob|undefined)=>ReactNode
}) {
  const [image,setImage] = useState<SheetState>('loading')
  const [attempt,retry] = useState(0)
  const connected = online || attempt > 0
  useEffect(()=>{
    const job = new AbortController()
    let local = ''
    settingImage(row,!full,connected,job.signal,attempt>0).then(blob=>{
      if(job.signal.aborted)return
      if(!blob){ setImage('failed');return }
      local = URL.createObjectURL(blob)
      setImage({url:local,blob,loaded:false})
    }).catch(()=>{ if(!job.signal.aborted)setImage('failed') })
    return ()=>{ job.abort(); if(local)URL.revokeObjectURL(local) }
  },[row,connected,full,attempt])
  // Selection uses the exact decoded preview, even if Cache Storage was unavailable.
  const preview = typeof image === 'object' && image.loaded ? image.blob : undefined
  return <>
    <div className="grid aspect-3/2 w-full place-items-center overflow-hidden rounded-lg bg-muted">
      {typeof image === 'object' ? <img src={image.url} alt={row.标题} className="size-full object-contain"
        onLoad={()=>setImage({...image,loaded:true})} onError={()=>setImage('failed')}/> :
        <div className="grid justify-items-center gap-2 text-xs text-muted-foreground">
          <span>{image==='failed'?t(connected?'图片读取失败':'尚未缓存'):t('读取中…')}</span>
          {full && image==='failed' && <Button size="sm" variant="outline" onClick={()=>{
            setImage('loading')
            retry(n=>n+1)
          }}>{connected?t('重试读取原图'):t('联网读取这张原图')}</Button>}
        </div>}
    </div>
    {children?.(preview)}
  </>
}

export function CharacterLibrary({done}:{done:()=>void}) {
  const {chooseSetting, safeMode, requestUnlockNsfw, privacyMarks,privacyReady,hydrated,recipe,draftLocked} = useStudio()
  const [data,setData]=useState<CharacterRow[]>([])
  const [online,setOnline]=useState(false)
  const [query,setQuery]=useState('')
  const [cached,setCached]=useState(new Set<string>())
  const [onlyCached,setOnlyCached]=useState(false)
  const [category,setCategory]=useState('')
  const [style,setStyle]=useState('')
  const [page,setPage]=useState(0)
  const [preview,setPreview]=useState<CharacterRow>()
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const file=useRef<HTMLInputElement>(null)
  const operation=useRef<AbortController|null>(null)
  const lang=useLang()
  useEffect(()=>{
    const ctrl=new AbortController()
    operation.current=ctrl
    loadSettingIndex(false,ctrl.signal).then(rows=>{
      if(rows && !ctrl.signal.aborted)setData(rows)
    }).catch(()=>{ if(!ctrl.signal.aborted)setNotice(t('本机清单不可用，请重新联网加载。')) })
    return ()=>{operation.current?.abort()}
  },[])
  const visible=useMemo(()=>privacyReady ? data.filter(row=>!safeMode ||
    (!restrictedCharacter(row) && !assetIsPrivate({id:settingId(row)},privacyMarks))) : [],[data,privacyReady,safeMode,privacyMarks])
  useEffect(()=>{
    if (preview) return
    const ctrl = new AbortController()
    const refresh = () => {
      void cachedSettingIds(visible,ctrl.signal).then(ids=>{
        if(!ctrl.signal.aborted)setCached(ids)
      }).catch(()=>{if(!ctrl.signal.aborted)setCached(new Set())})
    }
    refresh()
    window.addEventListener('focus',refresh)
    return ()=>{ ctrl.abort(); window.removeEventListener('focus',refresh) }
  },[visible,preview])
  const categories=[...new Set(visible.map(r=>r.分类))]
  const filter=categories.includes(category)?category:''
  const terms=searchTerms(query,lang)
  const results=visible.filter(r=>(!onlyCached||cached.has(r.id))&&(!filter||r.分类===filter)&&(!style||style===r.画风)&&
    terms.every(word=>r.检索.normalize('NFKC').toLocaleLowerCase(lang).includes(word)))
  const lastPage=Math.max(0,Math.ceil(results.length/PAGE)-1)
  const at=Math.min(page,lastPage)
  const shown=results.slice(at*PAGE,(at+1)*PAGE)
  const active=preview&&visible.includes(preview)?preview:undefined
  const locked=busy||!privacyReady||!hydrated||draftLocked
  async function run(action:(signal:AbortSignal)=>Promise<void>){
    if(busy)return
    operation.current?.abort()
    const ctrl=new AbortController()
    operation.current=ctrl
    setBusy(true);setNotice('')
    try { await action(ctrl.signal) }
    catch(err) {
      if(!ctrl.signal.aborted)setNotice(err instanceof TypeError?t('上游连接失败，请检查网络或改用本地设定图。'):t(err instanceof Error?err.message:'无法载入角色设定卡。'))
    } finally { if(operation.current===ctrl)setBusy(false) }
  }
  const choose=(source:CharacterRow|File,previewBlob?:Blob)=>void run(async signal=>{
    const local=source instanceof File
    const blob=local?source:previewBlob
    if(!blob)throw new Error('该原图未缓存，请先联网加载。')
    const portrait=await asSettingPortrait(blob,local?source.name:source)
    signal.throwIfAborted()
    await chooseSetting(portrait)
    if(signal.aborted)return
    toast.success(t('已切换为角色设定，尚未提交生成。'))
    done()
  })
  const connect=()=>void run(async signal=>{
    const rows=await loadSettingIndex(true,signal)
    signal.throwIfAborted()
    if(rows){setData(rows);setOnline(true);setPage(0);setPreview(undefined)}
  })
  const message=notice&&<p role="status" className="rounded-md bg-muted p-2 text-sm">{notice}</p>
  return <div className="space-y-4">
    <div className="rounded-xl border bg-muted/40 p-4 text-sm">
      <p className="font-medium">{t('图 1 角色设定卡 + 图 2 姿势')}</p>
      <p className="mt-1 text-muted-foreground">{t('设定卡决定人物和整套穿搭。原人像、服装、附图及手写词留在自由组合中，返回可恢复。')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={connect}>{online?t('重新读取清单'):t('联网加载上游角色卡')}</Button>
        <Button size="sm" variant="outline" disabled={locked} onClick={()=>file.current?.click()}><UploadIcon/>{t('本地设定图')}</Button>
        <input className="hidden" type="file" ref={file} accept="image/jpeg,image/png,image/webp" onChange={e=>{
          const f=e.target.files?.[0];e.target.value='';if(f)choose(f)
        }}/>
        {safeMode&&<Button size="sm" variant="outline" onClick={()=>requestUnlockNsfw()}>{t('完整图库 · 18+')}</Button>}
        {!!data.length&&<Button size="sm" disabled={busy} variant="ghost" onClick={()=>{
          if(!window.confirm(t('清除角色清单和缓存图片？不会删除当前配方或历史。')))return
          void run(async()=>{setOnline(false);setData([]);setPreview(undefined);setCached(new Set());setOnlyCached(false);await clearSettingCache()})
        }}>{t('清除卡库缓存')}</Button>}
      </div>
      <p className="mt-2 text-xs text-muted-foreground"><a href={CHAR_HOME} className="underline" target="_blank" rel="noreferrer">Anhao / GitHub</a> · {t('单独加载，不改原图库。联网后按需读取并缓存浏览的图片，不发送你的素材或密钥。仅供授权范围内使用。')}</p>
    </div>
    {draftLocked&&<p className="text-sm">{t('当前草稿已锁定，请先解锁。')}</p>}
    {message}
    {busy&&<p role="status" className="text-sm">{t('读取中…')}</p>}
    {!!data.length&&<>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={onlyCached} onChange={e=>{setOnlyCached(e.target.checked);setPage(0)}}/>
          {tr('仅原图已缓存','Cached originals only','เฉพาะต้นฉบับที่แคชไว้')}
        </label>
        <Input className="min-w-36 flex-1" placeholder={t('搜索角色、编号、发型或穿搭')} value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
        <select aria-label={t('画风')} className="h-9 rounded-md border bg-background px-2 text-sm" value={style} onChange={e=>{setStyle(e.target.value);setPage(0)}}>
          <option value="">{t('全部画风')}</option>{['写实','二次元'].map(s=><option key={s} value={s}>{t(s)}</option>)}
        </select>
        <select aria-label={t('角色分类')} className="h-9 rounded-md border bg-background px-2 text-sm" value={filter} onChange={e=>{setCategory(e.target.value);setPage(0)}}>
          <option value="">{t('全部分类')}</option>{categories.map(c=><option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="mr-auto">{t('当前匹配')} {results.length} / {data.length} · {online?t('按需联网'):t('仅本机缓存')}</span>
        <Button size="sm" variant="outline" disabled={!at} onClick={()=>setPage(at-1)}>{t('上一页')}</Button>
        {at+1} / {lastPage+1}
        <Button size="sm" variant="outline" disabled={at>=lastPage} onClick={()=>setPage(at+1)}>{t('下一页')}</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {shown.map(row=><button key={row.id+online+onlyCached} type="button" onClick={()=>setPreview(row)}
          className="min-w-0 rounded-xl border p-2 text-left hover:border-primary focus-visible:ring-2">
          <SheetImage row={row} online={online&&!onlyCached}/>
          {cached.has(row.id)&&<div className="mt-1 inline-block rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-800 dark:text-emerald-300">
            {tr('原图已缓存','Original cached','แคชต้นฉบับแล้ว')}</div>}
          <div className="mt-2 truncate text-sm font-medium">{row.姓名} · {row.标题}</div>
          <div className="truncate text-xs text-muted-foreground">{row.id} · {row.画风} · {row.分类}</div>
        </button>)}
      </div>
    </>}
    <Dialog open={!!active} onOpenChange={v=>{if(!v&&!busy){setPreview(undefined);setNotice('')}}}>
      {active&&<DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogTitle>{active.姓名} · {active.标题}</DialogTitle>
        <DialogDescription>{active.id} · {active.发型} · {active.穿搭摘要}</DialogDescription>
        <SheetImage key={active.id+online} row={active} online={online&&!onlyCached} full>
          {blob=><>
            {message}
            <div className="flex flex-wrap gap-2">
              <Button disabled={locked||!blob} onClick={()=>choose(active,blob)}>{recipe.portrait?.settingCard?t('更换设定卡'):t('用这张设定卡')}</Button>
              <Button disabled={busy} variant="outline" onClick={()=>setPreview(undefined)}>{t('返回列表')}</Button>
            </div>
          </>}
        </SheetImage>
      </DialogContent>}
    </Dialog>
  </div>
}

export function CharacterLibraryButton({disabled}:{disabled?:boolean}){
  const [open,setOpen]=useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button size="sm" variant="outline" disabled={disabled}><UserRoundCogIcon/>{t('角色设定库')}</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
      <DialogTitle>{t('角色设定库')}</DialogTitle>
      <DialogDescription>{t('选择已含穿搭的人物设定，或使用自己的设定图。')}</DialogDescription>
      <CharacterLibrary done={()=>setOpen(false)} />
    </DialogContent>
  </Dialog>
}
