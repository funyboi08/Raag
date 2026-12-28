import { create } from 'zustand'
import { call, on, platform } from '../lib/bridge'
import { load, save } from '../lib/db'
import { freeUrl, isLive } from '../lib/free'
import { away, useAway } from '../lib/online'
import { plural } from '../lib/text'
import type { Track } from '../lib/types'
import { useLibrary } from './library'
import { isKept, tooFull } from './offline'
import { onMobileData, useSettings } from './settings'
import { useUI } from './ui'

/*
 * Free songs that someone asked to keep on this device. They come one after the other, and what is left goes on after a restart.
 * YouTube Music's songs are not among them: only its own app may download those.
 */
interface Downloads { list: Track[]; /** How much of the first one is here, from 0 to 1. */ part: number; wait: '' | 'wifi' | 'away' }
export const useDownloads = create<Downloads>(() => ({ list: [], part: 0, wait: '' }))
const get = useDownloads.getState, set = useDownloads.setState, say = (text: string) => useUI.getState().say(text)

const KEY = 'downloads'
export const thisDevice = platform === 'android' ? 'phone' : 'Mac'
/** Radio has no end, and a file of your own is here already. */
export const downloadable = (t: Track) => !!t.free && !isLive(t)
let ids: { of: Track[]; set: Set<string | undefined> } | undefined
export const isDownloaded = (t: Track, kept = useLibrary.getState().kept) => {
  if (!downloadable(t)) return false
  if (ids?.of !== kept) ids = { of: kept, set: new Set(kept.filter(k => k.saved).map(k => k.free)) }
  return ids.set.has(t.free)
}

let now: Track | undefined, done: Track[] = [], failed = 0
const again = new Set<string>()      // These did not come the first time.

/** Lists a song under Downloads. Raag may have saved it before, after it was heard. */
const list = (t: Track) => useLibrary.setState(s => ({ kept: isKept(t, s.kept) ? s.kept.map(k => (k.free === t.free ? { ...k, saved: true } : k)) : [{ ...t, saved: true }, ...s.kept] }))
const put = (tracks: Track[]) => { set({ list: tracks }); void save(KEY, tracks).catch(() => {}) }

/** Puts free songs in line, and says how many still have to come. */
export function download(tracks: Track[]): number {
  const seen = new Set(get().list.map(t => t.free)), fresh: Track[] = []
  for (const t of tracks) if (downloadable(t) && !seen.has(t.free)) { seen.add(t.free); if (isKept(t)) list(t); else fresh.push(t) }
  if (fresh.length) { put([...get().list, ...fresh]); go() }
  return fresh.length
}

/** Takes songs out of the line. The ones that are here already stay. */
export function stopDownloads(tracks: Track[] = get().list) {
  const out = new Set(tracks.map(t => t.free))
  if (now && out.has(now.free)) { void call('song.stop', { id: now.free }).catch(() => {}); now = undefined }
  put(get().list.filter(t => !out.has(t.free)))
  if (!get().list.length) { done = []; failed = 0 }
  go()
}

/** Removes saved songs from this device. They can still be played with internet. */
export function dropDownloads(tracks: Track[]) {
  const out = new Set(tracks.filter(downloadable).map(t => t.free))
  for (const id of out) void call('song.drop', { id }).catch(() => {})
  useLibrary.setState(s => ({ kept: s.kept.filter(t => !out.has(t.free)) }))
}

function go() {
  if (now) return
  const t = get().list[0]
  const wait = !t ? '' : away() ? 'away' : useSettings.getState().wifiDownloads && onMobileData() ? 'wifi' : ''
  set({ wait, part: 0 })
  if (!t) return over()
  if (wait) return
  now = t
  call('song.fetch', { id: t.free, url: freeUrl(t.free!) }).catch((e: Error) => {
    if (now !== t) return
    if (e.message !== 'full') return next(t, false)
    now = undefined; done = []; failed = 0
    put([])
    set({ part: 0, wait: '' })
    say(tooFull('downloading'))
  })
}

function next(t: Track, ok: boolean) {
  now = undefined
  // Without a connection the song is not to blame. It stays first in line.
  if (!ok && away()) return go()
  // It gets a second chance after the others.
  if (!ok && !again.has(t.free!)) { again.add(t.free!); put([...get().list.filter(x => x.free !== t.free), t]); set({ part: 0 }); return void setTimeout(go, 2000) }
  again.delete(t.free!)
  if (ok) { list(t); done.push(t) } else failed++
  put(get().list.filter(x => x.free !== t.free))
  go()
}

function over() {
  if (done.length || failed) say(failed ? `${plural(failed, 'song')} could not be downloaded. Try again later` : done.length === 1 ? `“${done[0].title}” is saved on this ${thisDevice}` : `${plural(done.length, 'song')} are saved on this ${thisDevice}`)
  done = []; failed = 0
}

on('song.kept', ({ id }: { id: string }) => { if (now?.free === id) next(now, true) })
on('song.failed', ({ id }: { id: string }) => { if (now?.free === id) next(now, false) })
on('song.part', ({ id, part }: { id: string; part: number }) => { if (now?.free === id) set({ part: part / 100 }) })
useAway.subscribe(go)
useSettings.subscribe((s, was) => { if (s.wifiDownloads !== was.wifiDownloads) go() })
;(globalThis.navigator as any)?.connection?.addEventListener?.('change', go)

/** Goes on with what was not finished when Raag closed. */
export async function restoreDownloads() {
  const left = await load<Track[]>(KEY)
  if (left?.length) download(left)
}
