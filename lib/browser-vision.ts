export type Box = [number, number, number, number]
export type Scenario = 'corrections' | 'local_weed'
export type Sample = {
  id: string
  group: string
  name: string
  blob: Blob
  boxes: Box[]
  split: 'train' | 'valid'
}
export type Counts = { hit: number; extra: number; missed: number }
export type Version = {
  id: string
  group: string
  layers: number[][]
  before: Counts
  after: Counts
  train: number
  valid: number
  modelVersion: string
  adaptation?: string
  date: string
}
type Entry = Sample | Version
let dbPromise: Promise<IDBDatabase> | undefined
function database() {
  if (!dbPromise)
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('agro-field-studio', 1)
      request.onupgradeneeded = () => {
        for (const name of ['samples', 'versions']) {
          const store = request.result.createObjectStore(name, {
            keyPath: 'id',
          })
          store.createIndex('group', 'group')
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => {
        dbPromise = undefined
        reject(request.error)
      }
    })
  return dbPromise
}
export async function listEntries<T extends Entry>(
  store: string,
  group: string,
): Promise<T[]> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const req = db
      .transaction(store)
      .objectStore(store)
      .index('group')
      .getAll(group)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
export async function savedVersions(): Promise<Version[]> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const request = db.transaction('versions').objectStore('versions').getAll()
    request.onsuccess = () =>
      resolve(
        (request.result as Version[])
          .filter((v) => v.modelVersion === 'field-v1')
          .sort((a, b) => b.date.localeCompare(a.date)),
      )
    request.onerror = () => reject(request.error)
  })
}
export function versionName(version: Version) {
  const label =
    version.group === 'corrections'
      ? 'Исправленные рамки'
      : version.group.split('|').slice(1).join('|')
  return (
    label +
    ' · ' +
    new Date(version.date).toLocaleDateString('ru-RU') +
    ' · ' +
    version.id.slice(0, 5)
  )
}
export async function writeEntries(
  store: string,
  entries: Entry[],
  remove?: string,
) {
  const db = await database()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite'),
      table = tx.objectStore(store)
    for (const entry of entries) table.put(entry)
    if (remove) table.delete(remove)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error || Error('Storage unavailable'))
    tx.onerror = () => reject(tx.error)
  })
}
export async function photoKey(group: string, blob: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return (
    group +
    '|' +
    Array.from(new Uint8Array(hash), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('')
  )
}
export function runVision<T>(
  payload: object,
  progress: (s: string) => void,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'))
      return
    }
    const worker = new Worker('/vision/worker.js')
    function close() {
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    function abort() {
      close()
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }) => {
      if (data.progress) {
        progress(data.progress)
        return
      }
      close()
      if (data.error) reject(new Error(data.error))
      else resolve(data.result)
    }
    worker.onerror = (e) => {
      close()
      reject(new Error(e.message || 'Не удалось запустить модель в браузере.'))
    }
    worker.postMessage(payload)
  })
}
