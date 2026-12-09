export const MAX_PRIVATE_COSTUMES = 1600
export const MAX_PRIVATE_MEDIA_BYTES = 256 * 1024 * 1024
export const LEGACY_FAN_PACK = 'legacy'
export type FanIndexItem = { id: string; fanDigest: string; bytes: number }
export type FanPackInfo = { id: string; title: string; category: string }
export type FanAlbum<T extends FanIndexItem> = FanPackInfo & { items: T[] }
export type FanAlbumCollection<T extends FanIndexItem> = { albums: FanAlbum<T>[]; total: number; bytes: number }

export class FanPackConflict extends Error { constructor() { super('conflicting costume id') } }
export class FanPackCapacity extends Error { constructor() { super('collection size') } }
export class FanPackOverlap extends Error { constructor() { super('pack overlaps an installed album') } }

export function emptyFanCollection<T extends FanIndexItem>(): FanAlbumCollection<T> {
  return { albums: [], total: 0, bytes: 0 }
}

export function legacyFanPack(id: string): FanPackInfo {
  const value = /^T8-OUTFIT-R2-(\d+)$/.exec(id)
  const number = value ? Number(value[1]) : 0
  if (number >= 501 && number <= 600) return { id: 'swim-501-600', title: '泳装', category: '比基尼泳装' }
  if (number >= 1201 && number <= 1300) return { id: 'cabin-1201-1300', title: '空姐装', category: '性感空姐装' }
  if (number >= 1301 && number <= 1400) return { id: 'maid-1301-1400', title: '女仆装', category: '性感女仆装' }
  return { id: LEGACY_FAN_PACK, title: '旧版粉丝套装', category: '比基尼泳装' }
}

export function withFanAlbum<T extends FanIndexItem>(state: FanAlbumCollection<T>, info: FanPackInfo, imported: readonly T[]) {
  if (!imported.length) return { state, added: [] as T[] }
  const known = new Map(state.albums.flatMap(album => album.items.map(item => [item.id, { item, albumId: album.id }] as const)))
  const seen = new Set<string>()
  let existingCount = 0
  const added: T[] = []
  for (const item of imported) {
    if (seen.has(item.id) || !Number.isSafeInteger(item.bytes) || item.bytes <= 0) throw new FanPackConflict()
    seen.add(item.id)
    const prior = known.get(item.id)
    if (prior && prior.item.fanDigest !== item.fanDigest) throw new FanPackConflict()
    if (prior) existingCount++
    else added.push(item)
  }
  if (!added.length) return { state, added }
  if (existingCount && imported.some(item => known.has(item.id) && known.get(item.id)?.albumId !== info.id)) throw new FanPackOverlap()
  const total = state.total + added.length
  const bytes = state.bytes + added.reduce((sum, item) => sum + item.bytes, 0)
  if (total > MAX_PRIVATE_COSTUMES || bytes > MAX_PRIVATE_MEDIA_BYTES) throw new FanPackCapacity()
  const matching = state.albums.find(album => album.id === info.id)
  const albums = matching ? state.albums.map(album => album.id !== info.id ? album : { ...album, items: [...album.items, ...added] })
    : [...state.albums, { ...info, items: added }]
  return { state: { albums, total, bytes }, added }
}

export function withoutFanAlbum<T extends FanIndexItem>(state: FanAlbumCollection<T>, albumId: string) {
  const removing = state.albums.find(album => album.id === albumId)
  if (!removing) return { state, removed: [] as T[] }
  return {
    state: {
      albums: state.albums.filter(album => album.id !== albumId),
      total: state.total - removing.items.length,
      bytes: state.bytes - removing.items.reduce((sum, item) => sum + item.bytes, 0),
    },
    removed: removing.items,
  }
}

