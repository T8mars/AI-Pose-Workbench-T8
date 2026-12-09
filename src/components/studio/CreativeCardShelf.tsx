import { useEffect, useState } from 'react'
import { Layers3Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { useStudio } from '@/store/studioStore'
import { idbReadMany } from '@/lib/idbStorage'
import { CREATIVE_CARDS_KEY,CREATIVE_CARDS_LIMIT,CREATIVE_CARD_LABELS,creativeCardPrivate,creativeCardVisible,readableCreativeCards,type CreativeCard, type CreativeCardKind } from '@/lib/creativeCards'
import { NAMED_DRAFTS_KEY,type NamedDraft } from '@/lib/namedDrafts'
import { assetIsPrivate,isMarked,recipeIsPrivate } from '@/lib/manualPrivacy'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { STYLE_CARD_NOTE_LIMIT,STYLE_PRESETS } from '@/lib/stylePresets'
import { toast } from '@/lib/notifications'
import { t } from '@/i18n'
import { activeCharacterViews, CHARACTER_ANGLE_KINDS, CHARACTER_ANGLE_LABELS } from '@/lib/characterAngles'
import { readCharacterAngle } from '@/lib/characterAngleRaster'
import type { CharacterAngleKind } from '@/types/gallery'

type Action={type:'apply'|'remove';row:CreativeCard}

export function CreativeCardShelf() {
  const { recipe,apiConfig,safeMode,privacyReady,privacyMarks,hydrated,isGenerating,
    saveCreativeCard,applyCreativeCard,removeCreativeCard }=useStudio()
  const [open,setOpen]=useState(false)
  const [kind,setKind]=useState<CreativeCardKind>('portrait')
  const [name,setName]=useState('')
  const [note,setNote]=useState('')
  const [privateCard,setPrivateCard]=useState(false)
  const [angleFiles,setAngleFiles]=useState<Partial<Record<CharacterAngleKind,File>>>({})
  const [confirmedSame,setConfirmedSame]=useState(false)
  const [cards,setCards]=useState<CreativeCard[]>([])
  const [drafts,setDrafts]=useState<NamedDraft[]>([])
  const [ready,setReady]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [action,setAction]=useState<Action|null>(null)
  const [destination,setDestination]=useState('current')
  const displayError=(error:unknown)=>t(error instanceof Error?error.message:'创作卡操作失败。')
  async function refresh() {
    const [rows,named]=await idbReadMany([CREATIVE_CARDS_KEY,NAMED_DRAFTS_KEY])
    setCards(readableCreativeCards(rows))
    setDrafts(Array.isArray(named)?named:[])
    setReady(true)
  }
  useEffect(()=>{
    if (!open) return
    let active=true
    const resume=()=>{if(active) void refresh().catch(failure=>{if(active)setError(t(failure instanceof Error?failure.message:'创作卡操作失败。'))})}
    window.addEventListener('focus',resume)
    return ()=>{active=false;window.removeEventListener('focus',resume)}
  },[open])
  function toggle(next:boolean) {
    if (busy) return
    setOpen(next)
    setAngleFiles({});setConfirmedSame(false)
    if (!next) return
    setAction(null);setDestination('current');setError('');setReady(false)
    void refresh().catch(failure=>setError(displayError(failure)))
  }
  function choose(next:CreativeCardKind) {
    setKind(next);setAction(null);setName('');setError('')
    setNote(next==='style'?apiConfig.styleCardNote || '':'')
    setPrivateCard(false)
    setAngleFiles({});setConfirmedSame(false)
  }
  async function run(work:()=>Promise<void>) {
    if (busy || !ready) return
    setBusy(true);setError('')
    try { await work() } catch (failure) {
      setAction(null)
      setError(displayError(failure))
      await refresh().catch(()=>{})
    } finally { setBusy(false) }
  }

  const visible=cards.filter(card=>privacyReady && creativeCardVisible(card,privacyMarks,safeMode))
  const displayAction=action && visible.some(row=>row.id===action.row.id)?action:null
  const projects=drafts.filter(row=>privacyReady && (!safeMode || (!isMarked(privacyMarks,'draft',row.id) && !recipeIsPrivate(row.draft.recipe,privacyMarks) && !recipeHasRestrictedReference(row.draft.recipe))))
  const selected=projects.find(row=>row.id===destination)
  const hasAngleFiles=Object.values(angleFiles).some(Boolean)
  const heldAngles=kind==='portrait'?activeCharacterViews(recipe):[]
  const currentRef=kind==='style'?null:recipe[kind]
  const preview=t(CREATIVE_CARD_LABELS[kind])
  const styleLabel=t(STYLE_PRESETS[apiConfig.stylePreset]?.label || STYLE_PRESETS.realistic.label)

  return <Dialog open={open} onOpenChange={toggle}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={!hydrated || !privacyReady}><Layers3Icon />{t('创作卡')}</Button></DialogTrigger>
    <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{t('创作卡')}</DialogTitle>
        <DialogDescription>{t('素材与风格独立存放。可套用到当前或命名草稿，最多 {n} 张；不保存连接或密钥，不自动生成。',{n:CREATIVE_CARDS_LIMIT})}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!ready && !error && <p role="status" className="text-sm">{t('正在读取本机创作卡。')}</p>}
      {displayAction ? <div className="space-y-3 rounded-lg border p-3 text-sm">
        <p className="font-medium">{displayAction.row.name}</p>
        {displayAction.type==='apply' ? <>
          <p>{t(displayAction.row.kind==='portrait'?'只替换人像，不改变服装、姿势或提示词。':displayAction.row.kind==='costume'
            ? '只替换服装，不改变人像、姿势或提示词。':'只调整画风和风格补充，不替换参考图、手写提示词、模型或渠道。')}</p>
          <label className="block space-y-1">
            <span>{t('套用到哪个草稿')}</span>
            <select aria-label={t('套用到哪个草稿')} value={destination} disabled={busy} onChange={event=>setDestination(event.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2">
              <option value="current">{t('当前工作台')}</option>
              {projects.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
          </label>
          {displayAction.row.kind==='portrait' && !!displayAction.row.views?.length && <div className="flex flex-wrap gap-2">
            {displayAction.row.views.map(view=><figure key={view.kind} className="space-y-1 text-xs">
              <img src={view.png} alt={t(CHARACTER_ANGLE_LABELS[view.kind])} className="h-16 w-16 rounded object-contain" />
              <figcaption>{t(CHARACTER_ANGLE_LABELS[view.kind])}</figcaption>
            </figure>)}
          </div>}
          {displayAction.row.kind==='style' && <div className="rounded bg-muted/50 p-2 text-xs">
            <p>{t(STYLE_PRESETS[displayAction.row.style.preset].label)}</p>
            {displayAction.row.style.note && <p className="whitespace-pre-wrap break-words">{displayAction.row.style.note}</p>}
          </div>}
        </> : <p>{t('删除这张卡不会移除已经套用到草稿中的素材或风格。')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={()=>setAction(null)}>{t('取消')}</Button>
          {displayAction.type==='remove' ?
            <Button type="button" variant="destructive" disabled={busy} onClick={()=>void run(async()=>{
              await removeCreativeCard(displayAction.row.id,displayAction.row.revision)
              setAction(null);await refresh()
            })}>{t('确认删除卡片')}</Button>
            : <Button type="button" disabled={busy || isGenerating || (destination!=='current' && !selected)} onClick={()=>void run(async()=>{
              await applyCreativeCard(displayAction.row.id,displayAction.row.revision,selected)
              toast.success(t(selected?'已套用到命名草稿；当前工作台未变。':'创作卡已套用，可撤销；未提交生成。'))
              setAction(null)
              if (!selected)setOpen(false)
              else await refresh()
            })}>{t('确认套用卡片')}</Button>}
        </div>
      </div> : <>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('创作卡类型')}>
          {(Object.keys(CREATIVE_CARD_LABELS) as CreativeCardKind[]).map(key=>
            <Button key={key} type="button" size="sm" variant={key===kind?'secondary':'outline'} aria-pressed={key===kind} disabled={busy}
              onClick={()=>choose(key)}>{t(CREATIVE_CARD_LABELS[key])}</Button>)}
        </div>
        <form className="space-y-2 rounded-lg border p-3" onSubmit={event=>{event.preventDefault();void run(async()=>{
          if (hasAngleFiles && !confirmedSame) return
          const preserved=kind==='portrait'?new Map(heldAngles.map(view=>[view.kind,view])):new Map()
          for (const angle of CHARACTER_ANGLE_KINDS) {
            const file=angleFiles[angle]
            if (kind==='portrait' && file) preserved.set(angle,await readCharacterAngle(angle,file))
          }
          await saveCreativeCard({kind,name,note,privateLocal:privateCard,views:[...preserved.values()],portraitId:kind==='portrait'?recipe.portrait?.id:undefined})
          setName('');setPrivateCard(false);setAngleFiles({});setConfirmedSame(false);await refresh()
          toast.success(t('创作卡已保存在本机。'))
        })}}>
          <p className="text-sm font-medium">{t('从当前工作台保存 · {type}',{type:preview})}</p>
          <p className="text-xs text-muted-foreground">{kind==='style'?t('当前画风：{style}',{style:styleLabel}):!currentRef?t('请先选好对应素材。'):
            kind==='portrait'?recipe.portrait?.标题:recipe.costume?.服装名称}</p>
          <Input aria-label={t('创作卡名称')} placeholder={t('给创作卡命名')} value={name} maxLength={80} disabled={busy || !ready} onChange={event=>setName(event.target.value)} />
          {kind==='style' && <Textarea aria-label={t('风格补充')} placeholder={t('可选：填写光线、材质、色彩等视觉要求')} value={note}
            maxLength={STYLE_CARD_NOTE_LIMIT} rows={3} disabled={busy || !ready} onChange={event=>setNote(event.target.value)} />}
          {kind==='portrait' && <details className="rounded border p-2 text-xs">
            <summary className="min-h-8 cursor-pointer py-2">{t('同一角色的辅助角（可选）')}</summary>
            <p className="pb-2 text-muted-foreground">{t('主参考仍是当前人像；最多补三张同一角色的本地照片，不是额外角色。')}</p>
            {CHARACTER_ANGLE_KINDS.map(angle=><label key={angle} className="mb-2 grid gap-1">
              <span>{t(CHARACTER_ANGLE_LABELS[angle])}{heldAngles.some(view=>view.kind===angle) && ' · '+t('已保存')}</span>
              <Input aria-label={t(CHARACTER_ANGLE_LABELS[angle])} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy || !ready}
                onChange={event=>{const chosen=event.target.files?.[0];setAngleFiles(previous=>({...previous,[angle]:chosen}));setConfirmedSame(false)}} />
            </label>)}
            {hasAngleFiles && <label className="flex items-center gap-2">
              <input type="checkbox" checked={confirmedSame} disabled={busy} onChange={event=>setConfirmedSame(event.target.checked)} />
              {t('确认这些图与主参考是同一角色')}
            </label>}
          </details>}
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={privateCard} onChange={event=>setPrivateCard(event.target.checked)} disabled={busy || !ready} />
            {t('设为私密（安全模式隐藏）')}
          </label>
          <Button type="submit" size="sm" disabled={!ready || busy || !privacyReady || !name.trim() || hasAngleFiles && !confirmedSame || kind!=='style' && !currentRef}>{t('保存到卡架')}</Button>
          <p className="text-xs text-muted-foreground">{t('卡架仅保存在本机。套用时不复制整段提示词；角色一致性仍取决于所用模型。')}</p>
        </form>
        {ready && !visible.some(row=>row.kind===kind) && <p className="text-sm text-muted-foreground">{t('此类暂无可见的创作卡。')}</p>}
        <ul className="space-y-2">
          {visible.filter(row=>row.kind===kind).map(row=><li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
            {row.kind!=='style' && <img src={row.ref.缩略图} alt="" className="h-12 w-10 shrink-0 rounded object-cover" />}
            <div className="min-w-20 flex-1">
              <p title={row.name} className="truncate text-sm font-medium">{row.name}</p>
              {row.kind==='style' && <p className="truncate text-xs text-muted-foreground">{t(STYLE_PRESETS[row.style.preset].label)}</p>}
              {row.kind==='portrait' && !!row.views?.length && <p className="truncate text-xs text-muted-foreground">{t('{n} 张辅助角',{n:row.views.length})}</p>}
              {row.kind==='costume' && row.viewLabel && <p className="truncate text-xs text-muted-foreground">{row.viewLabel}</p>}
            </div>
            <ManualPrivacyTag kind="draft" id={row.id} inherited={creativeCardPrivate(row,{}) || row.kind!=='style' && assetIsPrivate(row.ref,privacyMarks)} />
            <Button type="button" size="sm" variant="outline" disabled={busy || isGenerating} onClick={()=>{setAction({type:'apply',row});setDestination('current')}}>{t('预览套用')}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>setAction({type:'remove',row})}>{t('删除卡片')}</Button>
          </li>)}
        </ul>
      </>}
    </DialogContent>
  </Dialog>
}
