import { create } from 'zustand'
import { ytm } from '../lib/bridge'
import { bestMatch } from '../lib/match'
import type { Shelf, Track } from '../lib/types'
import { useLibrary } from './library'

/** Finds something playable for an imported song: a file on this device first, then YouTube Music. */
export async function resolve(track: Track): Promise<Track> {
  if (track.videoId || track.localId) return track
  const local = bestMatch(track, useLibrary.getState().device)
  let found = local
  if (!found) {
    const query = `${track.title} ${track.artist}`.trim()
    const shelves = await ytm<Shelf[]>('search', { query, filter: 'songs' })
    found = bestMatch(track, shelves.flatMap(s => s.items).map(i => i.track).filter((t): t is Track => !!t).slice(0, 12))
  }
  const next: Track = found
    ? { ...track, id: found.id, videoId: found.videoId, localId: found.localId, art: track.art ?? found.art, duration: found.duration ?? track.duration, album: track.album ?? found.album, artistId: found.artistId, albumId: found.albumId, missing: undefined }
    : { ...track, missing: true }
  useLibrary.getState().replaceTrack(track.id, next)
  return next
}

export const useMatching = create<{ id: string | null; left: number }>(() => ({ id: null, left: 0 }))
const queue: string[] = []
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Matches a playlist in the background, three songs at a time: quick, but still gentle on the network. */
export async function matchPlaylist(id: string) {
  if (!queue.includes(id) && useMatching.getState().id !== id) queue.push(id)
  if (useMatching.getState().id) return
  for (let next = queue.shift(); next; next = queue.shift()) {
    for (let fails = 0; fails < 3;) {
      const open = useLibrary.getState().playlists.find(p => p.id === next)?.tracks.filter(t => !t.videoId && !t.localId && !t.missing) ?? []
      useMatching.setState({ id: next, left: open.length })
      if (!open.length) break
      const done = await Promise.allSettled(open.slice(0, 3).map(resolve))
      if (done.every(d => d.status === 'rejected')) { fails++; await pause(4000) } else fails = 0
      await pause(150)
    }
  }
  useMatching.setState({ id: null, left: 0 })
}
