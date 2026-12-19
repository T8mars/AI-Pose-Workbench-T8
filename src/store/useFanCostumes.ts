import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FanPackage } from '@/lib/fanCostumePack'
import { emptyFanCollection } from '@/lib/fanPackIndex'
import { installFanZip, loadFanIndex, readFanZip, removeFanAlbum } from '@/lib/fanPackStorage'

export function useFanCostumes() {
  const [index, setIndex] = useState<Awaited<ReturnType<typeof loadFanIndex>>>(() => emptyFanCollection())
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const channel = useRef<BroadcastChannel | undefined>(undefined)

  const install = useCallback(async (pack: FanPackage) => {
    const result = await installFanZip(pack)
    setIndex(result.index)
    setFailed(false)
    channel.current?.postMessage(null)
    return result.added
  }, [])

  const remove = useCallback(async (albumId: string) => {
    const result = await removeFanAlbum(albumId)
    setIndex(result.index)
    channel.current?.postMessage(null)
    return result.removed
  }, [])

  const retryRef = useRef<(() => void) | null>(null)
  const retry = () => retryRef.current?.()
  useEffect(() => {
    let active = true
    let revision = 0
    const bridge = typeof BroadcastChannel === 'function' ? new BroadcastChannel('t8-private-fan-index') : undefined
    channel.current = bridge
    const refresh = () => {
      const current = ++revision
      void loadFanIndex().then(saved => {
        if (active && revision === current) { setIndex(saved); setFailed(false) }
      }, () => {
        if (active && revision === current) setFailed(true)
      }).finally(() => { if (active && revision === current) setReady(true) })
    }
    retryRef.current = refresh
    refresh()
    bridge?.addEventListener('message', refresh)
    return () => { active = false; retryRef.current = null; channel.current = undefined; bridge?.close() }
  }, [])

  const items = useMemo(() => index.albums.flatMap(album => album.items), [index])
  return { retry, items, albums: index.albums, bytes: index.bytes, ready, failed, preview: readFanZip, install, remove }
}
