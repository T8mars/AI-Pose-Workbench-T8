import { useEffect, useMemo, useRef, useState } from 'react'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { PERSONAL_CHANGED, PERSONAL_KEYS } from '@/lib/personalArchive'
import { assetIsPrivate, type PrivacyMarks } from '@/lib/manualPrivacy'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { customReference, CUSTOM_REFERENCE_SECTIONS, type ReferenceKind, type ReferenceItems } from '@/lib/recipeImages'
import { t } from '@/i18n'

type Access = { ready: boolean; safeMode: boolean; marks: PrivacyMarks }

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
      void idbRead<ReferenceItems[K][]>(storageKey).then((stored) => {
        if (!active || request !== epoch.current) return
        if (stored !== undefined && !Array.isArray(stored)) throw new Error()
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
  }, [storageKey])

  function update(change: (previous: ReferenceItems[K][]) => ReferenceItems[K][], uploading = false) {
    if (!ready || !access.ready) return Promise.reject(new Error(t('自定义素材尚未加载')))
    const write = serial.current.catch(() => {}).then(async () => {
      const commit = async () => {
        const next = await idbUpdate<ReferenceItems[K][]>(storageKey, current => {
          if (current !== undefined && !Array.isArray(current)) throw new Error()
          return change(current ?? [])
        })
        ++epoch.current
        setItems(next)
        setReady(true)
        setError('')
        if (uploading) setUploadRevision(value => value + 1)
        channel.current?.postMessage({ storageKey })
      }
      if (navigator.locks) await navigator.locks.request(storageKey, commit)
      else await commit()
    })
    serial.current = write
    return write
  }

  async function upload(files: File[]) {
    const added: ReferenceItems[K][] = []
    const skipped: string[] = []
    for (const file of files) {
      try {
        added.push(await itemFromFile(kind, file))
      } catch (failure) {
        skipped.push(`${file.name}: ${failure instanceof Error ? failure.message : t('上传失败')}`)
      }
    }
    if (added.length) await update((previous) => [...added, ...previous], true)
    return { count: added.length, skipped }
  }

  function remove(id: string) {
    const selected = visible.find(item => item.id === id)
    return update(previous => {
      const index = previous.findIndex(item => item.id === id)
      if (!selected || index < 0 || previous[index].原图 !== selected.原图) throw new Error(t('删除失败'))
      return previous.filter((_, i) => i !== index)
    })
  }

  return { retry, items: visible, ready: ready && access.ready, error, upload, uploadRevision, remove }
}
