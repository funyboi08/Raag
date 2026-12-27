import { isFree } from './free'
import type { Track } from './types'

/** What devices that play together agree on. The one that acted last leads, and the others stay level with it. */
export interface Shared {
  /** Goes up with everything anyone does, so the latest wins on every device. */
  rev: number
  by: string
  index: number
  playing: boolean
  /** The song has not started yet, so its clock is not running. */
  loading: boolean
  at: number
  /** When `at` was true, by the clock of the device that sends it. */
  when: number
  repeat: 'off' | 'all' | 'one'
  shuffle: boolean
  /** Left out when it has not changed. */
  queue?: Track[]
  /** With shuffle on: where each song is in the list's own order. Raag 1.6 does not send it. */
  places?: number[]
  /** The songs that Raag chose, by their names, with the reasons. Raag 1.6 does not send it. */
  auto?: Record<string, string>
}

/** Two people can press a button at the same moment. Both devices then settle on the same one. */
export const newer = (a: Pick<Shared, 'rev' | 'by'>, b: Pick<Shared, 'rev' | 'by'>) => a.rev > b.rev || (a.rev === b.rev && a.by > b.by)

/** Where the song is now, going by a moment on another device. `offset` is how far that device's clock is ahead. */
export const nowAt = (s: Pick<Shared, 'at' | 'when' | 'playing' | 'loading'>, offset: number, now = Date.now()) =>
  s.playing && !s.loading ? Math.max(0, s.at + (now - (s.when - offset)) / 1000) : s.at

const WINDOW = 300
/** A queue as other devices can use it: without file numbers that only mean something here, and not endlessly long. */
export function packed(queue: Track[], index: number): { queue: Track[]; index: number } {
  const from = Math.max(0, index - 50)
  return {
    index: Math.max(0, index - from),
    queue: queue.slice(from, from + WINDOW).map(({ title, artist, album, duration, art, videoId, free, from: service, artistId, albumId, id }) => ({
      id: videoId ? 'yt:' + videoId : free ? free : 'imp:' + (id.startsWith('imp:') ? id.slice(4) : id.replace(/\W/g, '')),
      title, artist, album, duration, art: art?.startsWith('https://') && !art.includes('/device-art/') ? art : undefined, videoId, free, from: service, artistId, albumId,
    })),
  }
}

/** Reads those reasons from another device. */
export const reasons = (v: unknown): Record<string, string> => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(0, WINDOW).flatMap(([id, why]) => (typeof why === 'string' ? [[id, why.slice(0, 120)]] : []))) : {})
const text = (v: unknown, most = 400) => (typeof v === 'string' ? v.slice(0, most) : undefined)
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
/** Reads a queue that came from another device, and trusts nothing about its shape. */
export function unpacked(list: unknown): Track[] {
  return (Array.isArray(list) ? list.slice(0, WINDOW) : []).flatMap((t: any) => {
    const title = text(t?.title), id = text(t?.id), videoId = typeof t?.videoId === 'string' && /^[\w-]{6,20}$/.test(t.videoId) ? (t.videoId as string) : undefined, free = !videoId && isFree(t?.free) ? (t.free as string) : undefined, art = text(t?.art, 2000)
    if (!title || !id) return []
    return [{ id: videoId ? 'yt:' + videoId : free ? free : 'imp:' + id.replace(/^imp:/, ''), title, artist: text(t.artist) ?? '', album: text(t.album), duration: number(t.duration), art: art?.startsWith('https://') ? art : undefined, videoId, ...(free && { free }), artistId: text(t.artistId), albumId: text(t.albumId) }]
  })
}
