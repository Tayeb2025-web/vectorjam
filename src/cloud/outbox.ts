import { openLegacyDatabase } from '../storage'

type Pending = { id: string; update: Uint8Array }

export async function readPending(room: string) {
  const db = await openLegacyDatabase('vectorjam-sync')
  if (!db) return []
  return new Promise<Pending[]>((resolve, reject) => {
    const query = db.transaction('outbox').objectStore('outbox').index('room').getAll(room)
    query.onsuccess = () => { db.close(); resolve(query.result) }
    query.onerror = () => { db.close(); reject(query.error) }
  })
}

export async function clearUpdates(ids: string[]) {
  if (!ids.length) return
  const db = await openLegacyDatabase('vectorjam-sync')
  if (!db) return
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite')
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onabort = () => { db.close(); reject(tx.error) }
    for (const id of ids) tx.objectStore('outbox').delete(id)
  })
}
