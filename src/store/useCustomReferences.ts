import { useEffect, useRef, useState } from 'react'
import { idbRead, idbWrite } from '@/lib/idbStorage'
import { blobToDataUrl, rasterImageMime } from '@/lib/imageFiles'
import { customReference, CUSTOM_REFERENCE_SECTIONS, type ReferenceKind, type ReferenceItems } from '@/lib/recipeImages'
import { t } from '@/i18n'

// Keep the existing face key and record shape so previously uploaded faces still load.
const STORAGE_KEYS = {
  portrait: 'pose_atlas_custom_faces_v1',
  costume: 'pose_atlas_custom_costumes_v1',
  pose: 'pose_atlas_custom_poses_v1',
} as const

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

export function useCustomReferences<K extends ReferenceKind>(kind: K) {
  const storageKey = STORAGE_KEYS[kind]
  const [items, setItems] = useState<ReferenceItems[K][]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const serial = useRef(Promise.resolve())

  useEffect(() => {
    let active = true
    idbRead<ReferenceItems[K][]>(storageKey).then((stored) => {
      if (active) { setItems(stored ?? []); setReady(true) }
    }).catch(() => { if (active) setError(t('无法读取自定义素材，请恢复浏览器存储后刷新。')) })
    return () => { active = false }
  }, [storageKey])

  function update(change: (previous: ReferenceItems[K][]) => ReferenceItems[K][]) {
    if (!ready) return Promise.reject(new Error(t('自定义素材尚未加载')))
    const write = serial.current.catch(() => {}).then(async () => {
      const commit = async () => {
        const current = await idbRead<ReferenceItems[K][]>(storageKey) ?? []
        const next = change(current)
        await idbWrite(storageKey, next)
        setItems(next)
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
    if (added.length) await update((previous) => [...added, ...previous])
    return { count: added.length, skipped }
  }

  return { items, ready, error, upload, remove: (id: string) => update((previous) => previous.filter((item) => item.id !== id)) }
}
