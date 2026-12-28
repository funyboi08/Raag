/*
 * Answers from YouTube Music, Audius and the Internet Archive, kept on this device so a page opens at once and without internet.
 * They have a database of their own, so clearing them can never touch the library.
 */
let open: Promise<IDBDatabase> | undefined
const db = () => (open ??= new Promise((resolve, reject) => {
  const req = indexedDB.open('raag-cache', 1)
  req.onupgradeneeded = () => { for (const name of ['pages', 'sizes']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name) }
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => { open = undefined; reject(req.error) }
}))

async function run<T>(names: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest | void): Promise<T | undefined> {
  try {
    const tx = (await db()).transaction(names, mode)
    return await new Promise((resolve, reject) => {
      const req = work(tx)
      tx.oncomplete = () => resolve(req?.result as T | undefined)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  } catch { return undefined }      // Storage is off or full: pages just load as usual.
}

export interface Saved { value: unknown; at: number }
export const pages = {
  async read(key: string): Promise<Saved | undefined> {
    const p = await run<{ json: string; at: number }>(['pages'], 'readonly', tx => tx.objectStore('pages').get(key))
    return p && { value: JSON.parse(p.json), at: p.at }
  },
  async write(key: string, value: unknown) {
    const json = JSON.stringify(value)
    if (json) await run(['pages', 'sizes'], 'readwrite', tx => { tx.objectStore('pages').put({ json, at: Date.now() }, key); tx.objectStore('sizes').put(json.length, key) })
  },
  clear: () => run(['pages', 'sizes'], 'readwrite', tx => { tx.objectStore('pages').clear(); tx.objectStore('sizes').clear() }),
  size: async () => ((await run<number[]>(['sizes'], 'readonly', tx => tx.objectStore('sizes').getAll())) ?? []).reduce((sum, n) => sum + n, 0),
}

/** The songs of a page, or whatever else it lists. */
export const inside = (v: any): { id: string }[] | undefined => [v?.tracks, v?.items].find(Array.isArray)

/** A long list comes in parts. The first part alone must not replace a longer saved copy that begins the same way. */
export function shorter(fresh: any, saved: any): boolean {
  const now = inside(fresh), was = inside(saved)
  if (!fresh?.next || !now || !was || was.length <= now.length) return false
  return now.every((t, i) => t.id === was[i].id)
}
