import { useCallback, useEffect, useRef, useState } from 'react'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { REFERENCE_SHORTCUTS_KEY, normalizeReferenceShortcuts, updateReferenceShortcuts, type ReferenceShortcut, type ReferenceShortcuts } from '@/lib/referenceShortcuts'
import type { ReferenceKind } from '@/lib/recipeImages'

export function useReferenceShortcuts() {
  const [data, setData] = useState(normalizeReferenceShortcuts)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const event = useRef<BroadcastChannel | null>(null)
  const request = useRef(0)
  const retryRef = useRef<(() => void) | null>(null)
  const refresh = useCallback(() => retryRef.current?.(), [])
  useEffect(() => {
    let active = true
    const read = async () => {
      const current = ++request.current
      try {
        const saved = await idbRead<ReferenceShortcuts>(REFERENCE_SHORTCUTS_KEY)
        if (active && current === request.current) {
          setData(normalizeReferenceShortcuts(saved))
          setReady(true)
          setError(false)
        }
      } catch {
        if (active && current === request.current) {
          setData(normalizeReferenceShortcuts())
          setReady(false)
          setError(true)
        }
      }
    }
    retryRef.current = read
    const bus = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(REFERENCE_SHORTCUTS_KEY)
    event.current = bus
    if (bus) bus.onmessage = () => void refresh()
    window.addEventListener('focus', refresh)
    void read()
    return () => { active = false; retryRef.current = null; bus?.close(); event.current = null; window.removeEventListener('focus', refresh) }
  }, [refresh])
  const update = useCallback(async (kind: ReferenceKind, field: 'recent' | 'starred', entry: ReferenceShortcut, desired?: boolean, replaceOldest?: string) => {
    const saved = await idbUpdate<ReferenceShortcuts>(REFERENCE_SHORTCUTS_KEY, current => updateReferenceShortcuts(current, kind, field, entry, desired, replaceOldest))
    request.current++
    setData(saved); setReady(true); setError(false)
    event.current?.postMessage(null)
  }, [])
  return { data, ready, error, update, refresh }
}
