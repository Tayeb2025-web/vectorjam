type Pending = { id: string; room: string; update: Uint8Array }
let connection: Promise<IDBDatabase> | undefined

function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vectorjam-sync', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('outbox', { keyPath: 'id' }).createIndex('room', 'room')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return connection
}

export async function readPending(room: string) {
  const db = await database()
  return new Promise<Pending[]>((resolve, reject) => {
    const query = db.transaction('outbox').objectStore('outbox').index('room').getAll(room)
    query.onsuccess = () => resolve(query.result)
    query.onerror = () => reject(query.error)
  })
}

async function changeOutbox(write: (store: IDBObjectStore) => void) {
  const db = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    write(tx.objectStore('outbox'))
  })
}

export const queueUpdate = (entry: Pending) => changeOutbox(store => store.put(entry))
export const clearUpdates = (ids: string[]) => changeOutbox(store => ids.forEach(id => store.delete(id)))
