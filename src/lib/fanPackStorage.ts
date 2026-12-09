import { decodeFanPackage, FAN_COSTUME_KEY, type FanCostume, type FanPackage, type FanStoredItem } from '@/lib/fanCostumePack'
import { emptyFanCollection, legacyFanPack, withFanAlbum, withoutFanAlbum, type FanAlbumCollection } from '@/lib/fanPackIndex'
import { idbRead, idbReadMany, idbUpdateMany } from '@/lib/idbStorage'
import { blobToDataUrl } from '@/lib/imageFiles'
import type { CostumeItem } from '@/types/gallery'

type PrivateIndex = FanAlbumCollection<FanStoredItem>
const indexKey = 'pose_atlas_fan_index_v2'
const keyFor = (id: string) => 'pose_atlas_fan_original_v2:' + id

function legacyImage(url: string): Blob {
  const prefix = 'data:image/webp;base64,'
  if (!url.startsWith(prefix)) throw new Error('Invalid legacy fan image')
  const binary = atob(url.slice(prefix.length))
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new Blob([bytes], { type: 'image/webp' })
}

export async function loadFanIndex(): Promise<PrivateIndex> {
  const [existing, previous] = await idbReadMany([indexKey, FAN_COSTUME_KEY]) as [PrivateIndex | undefined, FanCostume[] | undefined]
  if (existing || !previous?.length) return existing ?? emptyFanCollection()
  let migrated = emptyFanCollection<FanStoredItem>()
  const originals = new Map<string, Blob>()
  for (const row of previous) {
    const { id, 原图, 预览图, ...rest } = row
    const original = legacyImage(原图 || 预览图)
    const info = legacyFanPack(id)
    originals.set(id, original)
    migrated = withFanAlbum(migrated, info, [{ ...rest, id, 原图: '', 预览图: '', 分类: info.category, bytes: original.size + row.缩略图.length,
      检索: [row.检索, info.category, info.title].join(' ') }]).state
  }
  const originalEntries = [...originals].map(([id, blob]) => [keyFor(id), blob] as const)
  try {
    return await idbUpdateMany([indexKey, FAN_COSTUME_KEY, ...originalEntries.map(([key]) => key)], ([current, old]) => {
      const committed = current as PrivateIndex | undefined
      if (committed) return { writes: [], result: committed }
      const actual = old as FanCostume[] | undefined
      if (!actual || actual.length !== previous.length || actual.some((row, i) => row.id !== previous[i].id || row.fanDigest !== previous[i].fanDigest)) {
        throw new Error('Fan library changed during migration')
      }
      return { writes: [[indexKey, migrated], ...originalEntries], deletes: [FAN_COSTUME_KEY], result: migrated }
    })
  } catch (error) {
    // A different tab may have committed the migration before this transaction started.
    const latest = await idbRead<PrivateIndex>(indexKey)
    if (latest) return latest
    throw error
  }
}

export async function readFanZip(archive: Blob) {
  const pack = await decodeFanPackage(archive)
  const index = await loadFanIndex()
  const plan = withFanAlbum(index, pack.info, pack.items)
  return { pack, newCount: plan.added.length, duplicates: pack.items.length - plan.added.length,
    addedBytes: plan.state.bytes - index.bytes, totalAfter: plan.state.total }
}

export async function installFanZip(pack: FanPackage) {
  await loadFanIndex()
  return idbUpdateMany([indexKey, ...pack.items.map(item => keyFor(item.id))], ([current]) => {
    const index = (current as PrivateIndex | undefined) ?? emptyFanCollection()
    const { state, added } = withFanAlbum(index, pack.info, pack.items)
    if (!added.length) return { writes: [], result: { index, added: 0 } }
    const entries = added.map(item => {
      const media = pack.originals.get(item.id)
      if (!media || !media.size || media.type !== 'image/webp') throw new Error('Missing verified original')
      return [keyFor(item.id), media] as const
    })
    return { writes: [[indexKey, state], ...entries], result: { index: state, added: added.length } }
  })
}

export async function removeFanAlbum(albumId: string) {
  const initial = await loadFanIndex()
  const ids = initial.albums.find(album => album.id === albumId)?.items.map(item => item.id)
  if (!ids) return { index: initial, removed: [] as string[] }
  return idbUpdateMany([indexKey, ...ids.map(keyFor)], ([current]) => {
    const index = (current as PrivateIndex | undefined) ?? emptyFanCollection()
    const { state, removed } = withoutFanAlbum(index, albumId)
    return { writes: state === index ? [] : [[indexKey, state]], deletes: removed.map(item => keyFor(item.id)),
      result: { index: state, removed: removed.map(item => item.id) } }
  })
}

export async function fanFullCostume<T extends CostumeItem>(item: T): Promise<T> {
  if (item.source !== 'fan' || item.原图.startsWith('data:image/webp;base64,')) return item
  const original = await idbRead<Blob>(keyFor(item.id))
  if (!original?.size || original.type !== 'image/webp') throw new Error('Missing private original')
  const url = await blobToDataUrl(original)
  return { ...item, 原图: url, 预览图: url }
}
