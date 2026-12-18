import type { Asset, Audit } from './audit'

type Stored = { assets: Asset; history: Audit }
type Table = keyof Stored
let opening: Promise<IDBDatabase> | undefined
function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('inktrace-v1', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('assets', { keyPath: 'id' })
      req.result.createObjectStore('history', { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}

export async function list<K extends Table>(table: K): Promise<Stored[K][]> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const req = db.transaction(table).objectStore(table).getAll()
    req.onsuccess = () => resolve(req.result.sort((a, b) => b.time - a.time))
    req.onerror = () => reject(req.error)
  })
}
export async function update<K extends Table>(table: K, insert: Stored[K][] = [], remove: string[] = []) {
  const db = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(table, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    const store = tx.objectStore(table)
    for (const key of remove) store.delete(key)
    for (const item of insert) store.put(item)
  })
}
