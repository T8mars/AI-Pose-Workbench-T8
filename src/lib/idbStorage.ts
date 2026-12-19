const DB_NAME = 'pose_atlas_studio_db'
const STORE_NAME = 'kv_store'
const DB_VERSION = 1

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function idbRead<T>(key: string): Promise<T | undefined> {
  const db = await openDb()
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(key)
      req.onsuccess = () => resolve(req.result as T | undefined)
      req.onerror = () => reject(req.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export async function idbReadMany(keys: readonly string[]): Promise<unknown[]> {
  const db = await openDb()
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      const requests = keys.map(key => store.get(key))
      tx.oncomplete = () => resolve(requests.map(request => request.result))
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('Browser storage read failed'))
    })
  } finally { db.close() }
}
export async function idbGet<T>(key: string): Promise<T | undefined> {
  try { return await idbRead<T>(key) } catch { return undefined }
}

export async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    // ignore storage errors in private browsing
  }
}

// 确认保存成功的操作必须等待事务提交。
export async function idbWrite<T>(key: string, value: T): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('浏览器存储写入失败'))
    })
  } finally { db.close() }
}

type StorageEntries = readonly (readonly [string, unknown])[]

// Opening a fresh database after showing a selection can lose the write on
// immediate navigation. Warm one editor-only connection during hydration.
// A closed or upgrading database falls back to opening a new connection.
export function createDraftWriter() {
  let live = true
  let connection: IDBDatabase | undefined
  function close() {
    live = false
    connection?.close()
    connection = undefined
  }
  void openDb().then(db => {
    if (!live) { db.close(); return }
    connection = db
    db.onversionchange = close
    db.onclose = close
  }).catch(() => { /* The next actual save reports storage failures. */ })
  return { write: (entries: StorageEntries) => idbWriteMany(entries, connection), close }
}

export async function idbWriteMany(entries: StorageEntries, connection?: IDBDatabase): Promise<void> {
  const db = connection ?? await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('浏览器存储写入失败'))
      try {
        const store = tx.objectStore(STORE_NAME)
        for (const [key, value] of entries) store.put(value, key)
        tx.commit?.()
      } catch (error) {
        tx.abort()
        reject(error)
      }
    })
  } finally { if (!connection) db.close() }
}

// Read and update within one transaction so a second tab cannot overwrite a newly queued job.
export async function idbUpdate<T>(key: string, change: (value: T | undefined) => T): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const request = store.get(key)
      let next: T
      let failure: unknown
      request.onsuccess = () => {
        try {
          const previous = request.result as T | undefined
          next = change(previous)
          // A no-op must not try to grow a full store (for example, querying an existing task).
          if (!Object.is(next, previous)) store.put(next, key)
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(next)
      tx.onerror = tx.onabort = () => reject(failure ?? tx.error ?? new Error('浏览器存储写入失败'))
    })
  } finally { db.close() }
}


/** Read dependencies and write changes in one transaction; a partial personal import is never visible. */
export async function idbUpdateMany<T>(keys: readonly string[],
  change: (values: readonly unknown[]) => { writes: readonly (readonly [string, unknown])[]; deletes?: readonly string[]; result: T }): Promise<T> {
  if (!keys.length || new Set(keys).size !== keys.length) throw new Error('Invalid storage transaction keys')
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      let result: T
      let failure: unknown
      let reads = keys.length
      const requests = keys.map(key => store.get(key))
      for (const request of requests) request.onsuccess = () => {
        if (--reads !== 0) return
        try {
          const planned = change(requests.map(item => item.result))
          result = planned.result
          for (const [key, value] of planned.writes) {
            if (!keys.includes(key)) throw new Error('Undeclared storage key')
            store.put(value, key)
          }
          for (const key of planned.deletes ?? []) {
            if (!keys.includes(key)) throw new Error('Undeclared storage key')
            store.delete(key)
          }
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = tx.onerror = () => reject(failure ?? tx.error ?? new Error('Local storage transaction failed'))
    })
  } finally { db.close() }
}
