import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FanPackage } from '@/lib/fanCostumePack'
import { emptyFanCollection } from '@/lib/fanPackIndex'
import { installFanZip, loadFanIndex, readFanZip, removeFanAlbum } from '@/lib/fanPackStorage'

export function useFanCostumes() {
  const [index, setIndex] = useState<Awaited<ReturnType<typeof loadFanIndex>>>(() => emptyFanCollection())
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [channel, setChannel] = useState<BroadcastChannel>()

  const install = useCallback(async (pack: FanPackage) => {
    const result = await installFanZip(pack)
    setIndex(result.index)
    setFailed(false)
    channel?.postMessage(null)
    return result.added
  }, [channel])

  const remove = useCallback(async (albumId: string) => {
    const result = await removeFanAlbum(albumId)
    setIndex(result.index)
    channel?.postMessage(null)
    return result.removed
  }, [channel])

  useEffect(() => {
    let active = true
    let revision = 0
    const bridge = typeof BroadcastChannel === 'function' ? new BroadcastChannel('t8-private-fan-index') : undefined
    setChannel(bridge)
    const refresh = () => {
      const current = ++revision
      void loadFanIndex().then(saved => {
        if (active && revision === current) { setIndex(saved); setFailed(false) }
      }, () => {
        if (active && revision === current) setFailed(true)
      }).finally(() => { if (active && revision === current) setReady(true) })
    }
    refresh()
    bridge?.addEventListener('message', refresh)
    return () => { active = false; bridge?.close() }
  }, [])

  const items = useMemo(() => index.albums.flatMap(album => album.items), [index])
  return { items, albums: index.albums, bytes: index.bytes, ready, failed, preview: readFanZip, install, remove }
}
