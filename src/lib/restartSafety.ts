import { TASK_STORAGE_KEY } from './generationTask'
import { idbReadMany } from './idbStorage'
import { BATCH_STORAGE_KEY } from './seedanceBatch'

type Reason = 'busy' | 'unknown' | 'unavailable'
type Snapshot = { state: 'ready'; known: number; queued: number } | { state: Reason }
type Release = () => void
type Reservation = { snapshot: Snapshot; release?: Release }

const LOCK = 'pose-atlas-generation-restart-v1'
const SINGLE = 't8-single-new-generation-v1'
let singleOwner = false

/** One writer for the shared active-task record, including across tabs. */
export function reserveSingleGeneration(): Promise<Release | undefined> {
  if (!navigator.locks) {
    if (singleOwner) return Promise.resolve(undefined)
    singleOwner=true
    return Promise.resolve(()=>{ singleOwner=false })
  }
  return new Promise(resolve=>{
    void navigator.locks.request(SINGLE,{mode:'exclusive',ifAvailable:true},lock=>{
      if (!lock) { resolve(undefined); return }
      return new Promise<void>(release=>resolve(release))
    }).catch(()=>resolve(undefined))
  })
}
const noop = () => {}
let localSubmissions = 0

type Entry = Record<string, unknown>
const object = (value: unknown): Entry | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Entry : undefined

function hasReceipt(task: unknown) {
  const entry = object(task)
  return Boolean(entry && [entry.taskId, entry.promptId].some(id => typeof id === 'string' && id.trim()))
}

export function restartSnapshot(single: unknown, stored: unknown): Snapshot {
  let known = 0
  let queued = 0
  if (single != null) {
    const record = object(single)
    if (!record) return { state: 'unavailable' }
    if (!hasReceipt(record.task)) return { state: 'unknown' }
    known++
  }
  if (stored != null) {
    const record = object(stored)
    if (!record) return { state: 'unavailable' }
    const batches = 'batches' in record ? record.batches : [record]
    if (!Array.isArray(batches)) return { state: 'unavailable' }
    for (const batch of batches) {
      const items = object(batch)?.items
      if (!Array.isArray(items)) return { state: 'unavailable' }
      for (const value of items) {
        const item = object(value)
        if (!item) return { state: 'unavailable' }
        if (item.status === 'done' || item.status === 'failed') continue
        if (item.status === 'queued' || item.status === 'preparing') { queued++; continue }
        if (item.status === 'submitting' || item.status === 'unknown') return { state: 'unknown' }
        if ((item.status === 'running' || item.status === 'attention') && hasReceipt(item.task)) known++
        else return { state: 'unavailable' }
      }
    }
  }
  return { state: 'ready', known, queued }
}

// Hold a shared lease until either the provider receipt is durably recorded or
// the non-recoverable request finishes. Use the origin-wide Web Lock between tabs.
export function beginSubmission(): Promise<Release | undefined> {
  if (!navigator.locks) {
    localSubmissions++
    let released = false
    return Promise.resolve(() => { if (!released) { released = true; localSubmissions-- } })
  }
  return new Promise((resolve) => {
    void navigator.locks.request(LOCK, { mode: 'shared', ifAvailable: true }, (lock) => {
      if (!lock) { resolve(undefined); return }
      return new Promise<void>((release) => resolve(release))
    }).catch(() => resolve(undefined))
  })
}

export async function reserveRestart(signal?: AbortSignal): Promise<Reservation> {
  if (localSubmissions) return { snapshot: { state: 'busy' } }
  if (!navigator.locks || signal?.aborted) return { snapshot: { state: 'unavailable' } }
  return new Promise((resolve) => {
    void navigator.locks.request(LOCK, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
      if (!lock) { resolve({ snapshot: { state: 'busy' } }); return }
      if (signal?.aborted) { resolve({ snapshot: { state: 'unavailable' } }); return }
      try {
        let abortRead: (() => void) | undefined
        const stop = new Promise<undefined>((done) => {
          abortRead = () => done(undefined)
          signal?.addEventListener('abort', abortRead, { once: true })
        })
        const stored = await Promise.race([idbReadMany([TASK_STORAGE_KEY, BATCH_STORAGE_KEY]), stop])
          .finally(() => { if (abortRead) signal?.removeEventListener('abort', abortRead) })
        if (!stored || signal?.aborted) { resolve({ snapshot: { state: 'unavailable' } }); return }
        const snapshot = restartSnapshot(stored[0], stored[1])
        if (snapshot.state !== 'ready') { resolve({ snapshot }); return }
        await new Promise<void>((done) => {
          const release = () => { signal?.removeEventListener('abort', release); done() }
          signal?.addEventListener('abort', release, { once: true })
          resolve({ snapshot, release })
        })
      } catch { resolve({ snapshot: { state: 'unavailable' } }) }
    }).catch(() => resolve({ snapshot: { state: 'unavailable' } }))
  })
}

export function listenForDesktopRestart() {
  const bridge = (window as Window & { desktopRestart?: NativeRestartBridge }).desktopRestart
  return bridge ? attachRestartBridge(bridge) : noop
}

type NativeRestartBridge = {
  listen: (reserve: (id: string) => Promise<Snapshot>, cancel: (id: string) => void) => () => void
}
function attachRestartBridge(bridge: NativeRestartBridge) {
  const pending = new Map<string, AbortController>()
  const unsubscribe = bridge.listen(async id => {
    const attempt = new AbortController()
    pending.set(id, attempt)
    const result = await reserveRestart(attempt.signal)
    if (!result.release) pending.delete(id)
    return result.snapshot
  }, id => {
    pending.get(id)?.abort()
    pending.delete(id)
  })
  return () => { unsubscribe(); for (const attempt of pending.values()) attempt.abort(); pending.clear() }
}
