import { onMobileData } from '../store/settings'
import { sizedArt } from './art'
import { ytm } from './bridge'
import { drawn } from './cover'
import { away } from './online'
import { pages } from './pages'
import type { Card, Collection, Track } from './types'

/*
 * Reads the account's playlists ahead, once a day and only on Wi-Fi, so each one opens at once and complete, with internet or
 * without. One request at a time, with a pause after each, so whatever someone does meanwhile comes first.
 */
const DAY = 86_400_000, MOST = 40
const rest = (ms: number) => new Promise(r => setTimeout(r, ms))
const recent = async (key: string) => { const p = await pages.read(key); return !!p && Date.now() - p.at < DAY && !(p.value as any)?.next }
let busy = false

export async function readAhead(pause = 900): Promise<number> {
  const stop = () => away() || onMobileData()
  if (busy || stop()) return 0
  busy = true
  let read = 0
  try {
    const lists = (await ytm<Card[]>('library')).slice(0, MOST)
    if (!lists.length) return 0
    await pages.write('library', lists)
    for (const { id, params } of lists) {
      const key = 'coll:' + id
      if (stop()) break
      if (await recent(key)) continue
      await rest(pause)
      try {
        const c = await ytm<Collection>('collection', { id, params }), tracks: Track[] = [...c.tracks]
        let next = c.next
        for (let i = 0; next && i < 60 && !stop(); i++) { await rest(pause / 3); const m = await ytm<{ tracks: Track[]; next?: string }>('more', { next }); tracks.push(...m.tracks); next = m.tracks.length ? m.next : undefined }
        // A list that was cut off would look complete, so only whole ones are kept.
        if (!tracks.length || next) continue
        await pages.write(key, { ...c, tracks, next: undefined })
        read++
        const cover = drawn(sizedArt(c.art, 268))
        if (cover && typeof Image !== 'undefined') new Image().src = cover
      } catch { /* It loads when it is opened. */ }
    }
  } catch { /* Tomorrow is another day. */ } finally { busy = false }
  return read
}
