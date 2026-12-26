import { assetIsPrivate,isMarked,recipeIsPrivate } from '@/lib/manualPrivacy'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { useStudio } from '@/store/studioStore'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { Section } from '@/components/common/FormSection'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { buildPersonalZip, PERSONAL_CHANGED, PERSONAL_KINDS, planPersonalImport, readPersonalZip, type PersonalArchive, type PersonalCatalog,
  type PersonalData, type PersonalSelection } from '@/lib/personalArchive'
import { applyPersonalImport, importSummary, readPersonalData } from '@/lib/personalArchiveStorage'

const collectionKeys = [...PERSONAL_KINDS, 'drafts'] as const
type Collection = typeof collectionKeys[number]
const labels: Record<Collection, string> = { portrait: '自定义人像', costume: '自定义服装', pose: '自定义姿势', drafts: '命名草稿' }
const emptySelection = () => ({ portrait: new Set<string>(), costume: new Set<string>(), pose: new Set<string>(), drafts: new Set<string>() })
const emptyData = (): PersonalData => ({ portrait: [], costume: [], pose: [], drafts: [] })

export function PersonalBackupPanel() {
  const {privacyReady,privacyMarks}=useStudio()
  const qc = useQueryClient()
  const file = useRef<HTMLInputElement>(null)
  const [data, setData] = useState<PersonalData>(emptyData)
  const portable: PersonalData = privacyReady ? {
    portrait: data.portrait.filter(item => !assetIsPrivate(item, privacyMarks)),
    costume: data.costume.filter(item => !assetIsPrivate(item, privacyMarks)),
    pose: data.pose.filter(item => !assetIsPrivate(item, privacyMarks)),
    drafts: data.drafts.filter(row => !isMarked(privacyMarks,'draft',row.id) && !recipeIsPrivate(row.draft.recipe,privacyMarks)),
  } : emptyData()
  const [chosen, setSelected] = useState<PersonalSelection>(emptySelection)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const read = useRef<AbortController | null>(null)
  const revision = useRef(0)
  const selected = emptySelection()
  for (const key of collectionKeys) {
    for (const item of portable[key]) if (chosen[key].has(item.id)) selected[key].add(item.id)
  }
  // A deleted or newly private item must not leave a ghost selection or
  // silently become selected again when the collection changes later.
  if (privacyReady && ready && collectionKeys.some(key => chosen[key].size !== selected[key].size)) setSelected(selected)
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null)
  const [pending, setPending] = useState<{ archive: PersonalArchive; target: PersonalData; catalogue: PersonalCatalog }>()
  const [keepEmpty, setKeepEmpty] = useState(false)
  const busyRef = useRef(false)
  const preview = useMemo(() => pending ? planPersonalImport(pending.target, pending.archive, pending.catalogue, keepEmpty) : undefined, [pending, keepEmpty])

  useEffect(() => {
    let active = true
    const refresh = () => {
      if (busyRef.current) return
      const request = ++revision.current
      void readPersonalData().then(current => {
        if (!active || request !== revision.current) return
        setData(current)
        setReady(true)
      }).catch(() => {
        // A best-effort notification refresh must not undo a committed receipt.
        if (active && request === revision.current) setStatus(previous => previous?.error === false ? previous :
          { error: true, text: t('无法读取本机个人素材。') })
      })
    }
    const abortRead = () => read.current?.abort()
    let bus: BroadcastChannel | undefined
    try { if (typeof BroadcastChannel !== 'undefined') bus = new BroadcastChannel(PERSONAL_CHANGED) }
    catch { /* In-tab events still work when cross-tab messaging is unavailable. */ }
    if (bus) bus.onmessage = refresh
    window.addEventListener(PERSONAL_CHANGED, refresh)
    refresh()
    return () => {
      active = false
      abortRead()
      bus?.close()
      window.removeEventListener(PERSONAL_CHANGED, refresh)
    }
  }, [])

  function flip(kind: Collection, id: string) {
    setSelected(previous => {
      const values = new Set(previous[kind])
      if (values.has(id)) values.delete(id)
      else values.add(id)
      return { ...previous, [kind]: values }
    })
  }

  async function exportLocal() {
    if (busyRef.current || pending) return
    busyRef.current = true
    setBusy(true)
    setStatus(null)
    try {
      const bundle = await buildPersonalZip(await readPersonalData(), selected,await readPrivacyMarks())
      const href = URL.createObjectURL(bundle.blob)
      const a = document.createElement('a')
      a.href = href
      a.download = 'T8-个人换机包-' + new Date().toISOString().slice(0,10) + '.t8personal.zip'
      a.click()
      setTimeout(() => URL.revokeObjectURL(href), 1500)
      setStatus({ error: false, text: t('已导出 {assets} 项素材和 {drafts} 份草稿，排除 {omitted} 项不能迁移的内容。', {
        assets: bundle.manifest.assets.length, drafts: bundle.manifest.drafts.length, omitted: bundle.manifest.omissions,
      }) })
    } catch { setStatus({ error: true, text: t('无法生成个人换机包，请检查选项和文件大小。') }) }
    finally { busyRef.current = false; setBusy(false) }
  }

  async function readPackage(input: File) {
    if (busyRef.current) return
    const controller = new AbortController()
    read.current = controller
    const { signal } = controller
    setReading(true)
    busyRef.current = true
    setBusy(true)
    setPending(undefined)
    setStatus(null)
    setKeepEmpty(false)
    try {
      const archive = await readPersonalZip(input, signal)
      if (signal.aborted) return
      const required = (kind: typeof PERSONAL_KINDS[number]) => archive.manifest.drafts.some(row => row.refs[kind]?.type === 'catalog')
      const [portraits, costumes, poses] = await Promise.all([
        required('portrait') ? qc.ensureQueryData(portraitsQuery).catch(() => []) : [],
        required('costume') ? qc.ensureQueryData(costumesQuery).catch(() => []) : [],
        required('pose') ? qc.ensureQueryData(posesQuery).then(value => value.allItems).catch(() => []) : [],
      ])
      const catalogue = { portrait: portraits, costume: costumes, pose: poses }
      if (signal.aborted) return
      const target = await readPersonalData()
      if (signal.aborted) return
      revision.current++
      setData(target)
      setReady(true)
      setPending({ archive, catalogue, target })
    } catch { if (!signal.aborted) setStatus({ error: true, text: t('换机包校验失败，未修改本机素材。') }) }
    finally { if (!signal.aborted) { busyRef.current = false; setBusy(false); setReading(false) } }
  }

  async function importNow() {
    if (!pending || !preview || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setStatus(null)
    try {
      const plan = await applyPersonalImport(pending.archive, pending.catalogue, keepEmpty, importSummary(preview, pending.target))
      revision.current++
      setData(plan.result)
      setPending(undefined)
      setStatus({ error: false, text: t('已导入 {assets} 项素材和 {drafts} 份草稿，原有内容未覆盖。', { assets: plan.added, drafts: plan.drafts }) })
    } catch {
      setStatus({ error: true, text: t('未能完成导入，请检查存储空间或重新载入预览。原有内容未覆盖。') })
    } finally { busyRef.current = false; setBusy(false) }
  }

  return <Section title={t('个人换机包')} desc={t('备份自定义素材和命名草稿。不包含内置图库、API Key、私人粉丝套装、任务或生成历史。')} className="@lg/section:grid-cols-1">
    <p className="text-xs text-muted-foreground">{t('3D 姿势仅备份定稿图片、输出类型和机位；不包含可编辑骨架或原始 GLB。')}</p>
    <div className="grid min-w-0 gap-3">
      {!pending && <div className="grid gap-2 sm:grid-cols-2">
        {collectionKeys.map(key => <details key={key} className="min-w-0 rounded-md border p-2">
          <summary className="cursor-pointer text-sm">{t(labels[key])} ({portable[key].length}) · {t('已选 {n} 项', { n: selected[key].size })}</summary>
          <Button type="button" size="sm" variant="ghost" disabled={!portable[key].length || !privacyReady || busy}
            onClick={() => setSelected(prev => ({ ...prev, [key]: prev[key].size === portable[key].length ? new Set() : new Set(portable[key].map(x => x.id)) }))}>
            {selected[key].size && selected[key].size === portable[key].length ? t('取消选择本组') : t('选择本组全部')}
          </Button>
          <ul className="max-h-48 overflow-auto">
            {(privacyReady?portable[key]:[]).map(item => <li key={item.id}><label className="flex items-center gap-2 p-1 text-xs">
              <input type="checkbox" checked={selected[key].has(item.id)} onChange={() => flip(key, item.id)} disabled={busy} />
              <span className="truncate">{'姿势名称' in item ? item.姿势名称 : '服装名称' in item ? item.服装名称 : '标题' in item ? item.标题 : item.name}</span>
            </label></li>)}
          </ul>
        </details>)}
      </div>}
      {pending && preview && <div className="grid gap-2 rounded-md border p-3 text-sm" aria-label={t('换机包导入预览')}>
        <p className="font-medium">{t('换机包导入预览')}</p>
        <p>{t('将新增 {assets} 项素材、{drafts} 份草稿；重复 {duplicates}，冲突 {conflicts}，缺少引用 {missing}，已排除 {omitted}。', {
          assets: preview.added, drafts: preview.drafts, duplicates: preview.duplicates, conflicts: preview.conflicts, missing: preview.missingRefs, omitted: preview.omitted,
        })}</p>
        {preview.missingRefs > 0 && <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={keepEmpty} disabled={busy} onChange={event => setKeepEmpty(event.target.checked)} />
          {t('引用缺失时保留空槽；否则跳过受影响的草稿。')}
        </label>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={busy || !preview.added && !preview.drafts} onClick={() => void importNow()}>{t('确认导入个人资料')}</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { setPending(undefined); setStatus(null) }}>{t('取消')}</Button>
        </div>
      </div>}
      {!pending && <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!ready || !privacyReady || busy || !collectionKeys.some(key => selected[key].size)}
          onClick={() => void exportLocal()}>{t('导出已选个人资料')}</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => file.current?.click()}>{t('导入个人换机 ZIP')}</Button>
        {reading && <Button type="button" size="sm" variant="outline" onClick={() => {
          read.current?.abort()
          busyRef.current = false
          setBusy(false)
          setReading(false)
        }}>{t('取消')}</Button>}
        <input type="file" accept=".zip,application/zip" ref={file} hidden onChange={event => {
          const picked = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (picked) void readPackage(picked)
        }} />
      </div>}
      {busy && <p role="status" className="text-sm text-muted-foreground">{t('处理中')}</p>}
      {status && <p role={status.error ? 'alert' : 'status'} className={status.error ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{status.text}</p>}
    </div>
  </Section>
}
