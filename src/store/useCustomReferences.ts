import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { idbReadMany, idbUpdateMany } from '@/lib/idbStorage'
import { PERSONAL_CHANGED, PERSONAL_KEYS } from '@/lib/personalArchive'
import { assetIsPrivate, changedPrivacy, PRIVACY_MARKS_KEY, type PrivacyMarks } from '@/lib/manualPrivacy'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { customReference, CUSTOM_REFERENCE_SECTIONS, type ReferenceKind, type ReferenceItems } from '@/lib/recipeImages'
import { planReferenceImport, type ImportChoice, type ReferencePreview } from '@/lib/referenceImport'
import { t } from '@/i18n'

type Access = { ready: boolean; safeMode: boolean; marks: PrivacyMarks; syncStored: (value: PrivacyMarks, announce?: boolean) => void }

function readMarks(data: unknown) {
  if (data === undefined) return {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
  return data as PrivacyMarks
}

async function itemFromFile<K extends ReferenceKind>(kind: K, file: File) {
  if (!file.size || file.size > 20_000_000) throw new Error(t('图片必须大于 0 且不超过 20 MB'))
  const mime = await rasterImageMime(file)
  if (!mime) throw new Error(t('请选择有效的 PNG、JPG、WebP、GIF 或 AVIF 图片'))
  const image = file.slice(0, file.size, mime)
  const bitmap = await createImageBitmap(image).catch(() => { throw new Error(t('图片读取失败')) })
  try {
    const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 80) || CUSTOM_REFERENCE_SECTIONS[kind]
    return customReference(kind, name, await blobToDataUrl(image), bitmap.width, bitmap.height, file.size)
  } finally { bitmap.close() }
}

export function useCustomReferences<K extends ReferenceKind>(kind: K, access: Access) {
  const storageKey = PERSONAL_KEYS[kind]
  const [items, setItems] = useState<ReferenceItems[K][]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [uploadRevision, setUploadRevision] = useState(0)
  const serial = useRef(Promise.resolve())
  const channel = useRef<BroadcastChannel | null>(null)
  const epoch = useRef(0)
  const { syncStored } = access
  const currentAccess = useRef(access)
  useLayoutEffect(() => { currentAccess.current = access }, [access])
  // Only project the public list. Every write still starts from the full persisted collection.
  const visible = useMemo(() => !access.ready ? [] : access.safeMode
    ? items.filter(item => !assetIsPrivate(item, access.marks)) : items,
  [items, access.ready, access.safeMode, access.marks])

  const retryRef = useRef<(() => void) | null>(null)
  const retry = () => retryRef.current?.()
  useEffect(() => {
    let active = true
    const refresh = () => {
      const request = ++epoch.current
      void idbReadMany([storageKey, PRIVACY_MARKS_KEY]).then(([stored, raw]) => {
        if (!active || request !== epoch.current) return
        if (stored !== undefined && !Array.isArray(stored)) throw new Error()
        // Never render a new private import with the preceding tab's labels.
        syncStored(readMarks(raw))
        setItems(stored ?? [])
        setReady(true)
        setError('')
      }).catch(() => {
        if (!active || request !== epoch.current) return
        setItems([])
        setReady(false)
        setError(t('无法读取自定义素材，请恢复浏览器存储后刷新。'))
      })
    }
    const bus = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(PERSONAL_CHANGED)
    channel.current = bus
    if (bus) bus.onmessage = event => {
      if (!event.data?.storageKey || event.data.storageKey === storageKey) refresh()
    }
    window.addEventListener(PERSONAL_CHANGED, refresh)
    retryRef.current = refresh
    refresh()
    return () => { active = false; retryRef.current = null; bus?.close(); channel.current = null; window.removeEventListener(PERSONAL_CHANGED, refresh) }
  }, [storageKey, syncStored])

  type Row = ReferenceItems[K]
  type Change = { rows: Row[]; labels?: PrivacyMarks; count?: number }
  function update(change: (previous: Row[], labels: PrivacyMarks) => Change) {
    let saved = 0
    const write = serial.current.catch(() => {}).then(async () => {
      const commit = async () => {
        const next = await idbUpdateMany([storageKey, PRIVACY_MARKS_KEY], ([current, raw]) => {
          if (!currentAccess.current.ready || !ready || (current !== undefined && !Array.isArray(current))) throw new Error()
          const labels = readMarks(raw)
          const result = change(current ?? [], labels)
          const writes: [string, unknown][] = []
          if (result.count !== 0) writes.push([storageKey, result.rows])
          if (result.labels) writes.push([PRIVACY_MARKS_KEY, result.labels])
          return { writes, result: { ...result, marks: result.labels ?? labels } }
        })
        ++epoch.current
        syncStored(next.marks, !!next.labels)
        setItems(next.rows)
        setReady(true)
        setError('')
        saved = next.count ?? 0
        if (saved) setUploadRevision(value => value + 1)
        if (next.count !== 0) channel.current?.postMessage({ storageKey })
      }
      if (navigator.locks) await navigator.locks.request(storageKey, commit)
      else await commit()
    })
    serial.current = write
    return write.then(() => saved)
  }

  async function upload(files: File[]): Promise<ReferencePreview> {
    const incoming: Row[] = []
    const skipped: string[] = []
    for (const file of files) {
      try {
        incoming.push(await itemFromFile(kind, file))
      } catch (failure) {
        skipped.push(`${file.name}: ${failure instanceof Error ? failure.message : t('上传失败')}`)
      }
    }
    const [old, raw] = await idbReadMany([storageKey, PRIVACY_MARKS_KEY])
    const { safeMode, ready: loaded } = currentAccess.current
    if (!loaded || !ready || (old !== undefined && !Array.isArray(old))) throw new Error()
    const { decisions, fresh, within, existing, sameName, added } = planReferenceImport(old ?? [], incoming, safeMode, readMarks(raw))
    let used = false
    async function commit({ keepCopies, privateBatch }: ImportChoice) {
      if (used) throw new Error()
      used = true
      return update((previous, marks) => {
        const now = planReferenceImport(previous, incoming, safeMode, marks)
        // Check the actual rows, not just the count; tabs may import concurrently.
        if (currentAccess.current.safeMode !== safeMode || now.decisions.some((value, i) => value !== decisions[i]))
          throw new Error(t('图库或显示模式已变化，请重新选择文件。'))
        const add = keepCopies ? incoming : now.added
        if (!add.length) return { rows: previous, count: 0 }
        const labels = privateBatch
          ? add.reduce((next, item) => changedPrivacy(next, 'asset', item.id, true), marks)
          : undefined
        return { rows: [...add, ...previous], labels, count: add.length }
      })
    }
    async function compare(signal: AbortSignal) {
      const version = epoch.current
      const [previous, rawLabels] = await idbReadMany([storageKey, PRIVACY_MARKS_KEY])
      if (used || !currentAccess.current.ready || currentAccess.current.safeMode !== safeMode ||
        (previous !== undefined && !Array.isArray(previous))) throw new Error()
      const labels = readMarks(rawLabels)
      const { checkSimilarity } = await import('@/lib/referenceSimilarity')
      const result = await checkSimilarity(added, previous ?? [], labels, signal)
      const [after] = await idbReadMany([PRIVACY_MARKS_KEY])
      signal.throwIfAborted()
      if (used || version !== epoch.current || !currentAccess.current.ready || currentAccess.current.safeMode !== safeMode ||
          JSON.stringify(readMarks(after)) !== JSON.stringify(labels)) throw new Error()
      return result
    }
    return { fresh, within, existing, sameName, skipped, commit, compare }
  }

  function remove(id: string) {
    const selected = visible.find(item => item.id === id)
    return update(previous => {
      const index = previous.findIndex(item => item.id === id)
      if (!selected || index < 0 || previous[index].原图 !== selected.原图) throw new Error(t('删除失败'))
      return { rows: previous.filter((_, i) => i !== index) }
    }).then(() => undefined)
  }

  return { retry, items: visible, ready: ready && access.ready, error, upload, uploadRevision, remove }
}
