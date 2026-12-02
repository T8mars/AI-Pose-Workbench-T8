import { useCallback, useEffect, useState } from 'react'
import { decodeFanCostumes, FAN_COSTUME_KEY, type FanCostume } from '@/lib/fanCostumePack'
import { idbRead, idbUpdate } from '@/lib/idbStorage'

export function useFanCostumes() {
  const [items, setItems] = useState<FanCostume[]>([])
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)

  const importZip = useCallback(async (zip: Blob) => {
    const imported = await decodeFanCostumes(zip)
    let added = 0
    const result = await idbUpdate<FanCostume[]>(FAN_COSTUME_KEY, saved => {
      const index = new Map((saved ?? []).map(item => [item.id, item]))
      for (const item of imported) {
        const prior = index.get(item.id)
        if (prior && prior.fanDigest !== item.fanDigest) throw new Error('conflicting costume id')
        if (!prior) { index.set(item.id, item); added++ }
      }
      if (index.size > 300) throw new Error('collection size')
      return [...index.values()]
    })
    setItems(result)
    return added
  }, [])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const existing = await idbRead<FanCostume[]>(FAN_COSTUME_KEY)
        if (!active) return
        setItems(existing ?? [])
      } catch {
        if (active) setFailed(true)
      } finally { if (active) setReady(true) }
    })()
    return () => { active = false }
  }, [importZip])

  return { items, ready, failed, importZip }
}
