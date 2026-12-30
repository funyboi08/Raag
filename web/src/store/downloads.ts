import { create } from 'zustand'
import { call, on, platform, ytm } from '../lib/bridge'
import { load, save } from '../lib/db'
import { freeUrl, isLive } from '../lib/free'
import { away, useAway } from '../lib/online'
import { plural } from '../lib/text'
import type { Track } from '../lib/types'
import type { Held } from '../ytm/held'
import { useLibrary } from './library'
import { isKept, nameOf, tooFull } from './offline'
import { onMobileData, useSettings } from './settings'
import { useUI } from './ui'

/*
 * Songs that stay on this device. They come one after the other, and what is left goes on after a restart.
 * Raag saves free songs itself. A song from YouTube Music is downloaded by YouTube's own page inside Raag, which has a Download
 * button for accounts with Premium: YouTube keeps it, protected, and Raag only presses the button.
 */
/** `quiet`: nobody asked for this one, it was played. It comes after the others and without a word. */
type Coming = Track & { quiet?: boolean }
export interface Downloads { list: Coming[]; /** How much of the first one is here, from 0 to 1. */ part: number; wait: '' | 'wifi' | 'away' }
export const useDownloads = create<Downloads>(() => ({ list: [], part: 0, wait: '' }))
const get = useDownloads.getState, set = useDownloads.setState, say = (text: string) => useUI.getState().say(text)

const KEY = 'downloads'
export const thisDevice = platform === 'android' ? 'phone' : 'Mac'
/** Can this account download YouTube Music's songs here? */
export const keeps = () => !!useUI.getState().account.keeps
/** Radio has no end, and a file of your own is here already. */
export const downloadable = (t: Track, premium = keeps()) => (t.free ? !isLive(t) : !!t.videoId && !t.localId && premium)
let ids: { of: Track[]; set: Set<string | undefined> } | undefined
export const isDownloaded = (t: Track, kept = useLibrary.getState().kept) => {
  if (ids?.of !== kept) ids = { of: kept, set: new Set(kept.filter(k => k.saved).map(nameOf)) }
  return !!nameOf(t) && ids.set.has(nameOf(t))
}

let now: Coming | undefined, done: Track[] = [], failed = 0, refused = 0
const again = new Set<string>()      // These did not come the first time.

/** Lists a song as kept, and under Downloads when someone asked for it. */
const list = ({ quiet, ...t }: Coming) => useLibrary.setState(s => ({ kept: isKept(t, s.kept) ? (quiet ? s.kept : s.kept.map(k => (nameOf(k) === nameOf(t) ? { ...k, saved: true } : k))) : [quiet ? t : { ...t, saved: true }, ...s.kept] }))
const put = (tracks: Coming[]) => { set({ list: tracks }); void save(KEY, tracks).catch(() => {}) }

/** Puts songs in line, and says how many still have to come. */
export function download(tracks: Coming[]): number {
  const line = get().list, asked = new Set(line.filter(t => !t.quiet).map(nameOf)), fresh: Coming[] = []
  for (const t of tracks) if (downloadable(t) && !asked.has(nameOf(t))) { asked.add(nameOf(t)); if (isKept(t)) list(t); else fresh.push(t) }
  if (!fresh.length) return 0
  // What was asked for goes before what was only played.
  const mine = new Set(fresh.map(nameOf))
  put([...line.filter(t => !t.quiet), ...fresh, ...line.filter(t => t.quiet && !mine.has(nameOf(t)))])
  go()
  return fresh.length
}

/** Someone listened to this song, so it stays on this device. */
export function keepPlayed(t: Track) {
  if (!t.videoId || !downloadable(t) || isKept(t) || get().list.some(x => nameOf(x) === nameOf(t)) || !useSettings.getState().keepPlayed) return
  put([...get().list, { ...t, quiet: true }])
  go()
}

/** Takes songs out of the line. The ones that are here already stay. */
export function stopDownloads(tracks: Track[] = get().list) {
  const out = new Set(tracks.map(nameOf))
  if (now && out.has(nameOf(now))) { if (now.free) void call('song.stop', { id: now.free }).catch(() => {}); now = undefined }
  put(get().list.filter(t => !out.has(nameOf(t))))
  if (!get().list.length) { done = []; failed = refused = 0 }
  go()
}

/** Removes kept songs from this device. They can still be played with internet. */
export function dropDownloads(some: Track[]) {
  const tracks = some.filter(t => !isLive(t)), out = new Set(tracks.map(nameOf)), theirs = tracks.filter(t => !t.free && t.videoId).map(t => t.videoId!)
  for (const t of tracks) if (t.free) void call('song.drop', { id: t.free }).catch(() => {})
  if (theirs.length) { theirs.forEach(id => gone.add(id)); void ytm('unkeep', { videoIds: theirs }).catch(() => {}) }
  useLibrary.setState(s => ({ kept: s.kept.filter(t => !out.has(nameOf(t))) }))
}

function go() {
  if (now) return
  // YouTube's page can take a moment to say who is signed in, so its songs wait and the others go first.
  const t = get().list.find(x => downloadable(x))
  const wait = !t ? '' : away() ? 'away' : useSettings.getState().wifiDownloads && onMobileData() ? 'wifi' : ''
  set({ wait, part: 0 })
  if (!t) return over()
  if (wait) return
  now = t
  if (!t.free) {
    gone.delete(t.videoId!)
    call('ytm', { method: 'keep', params: { videoId: t.videoId } }, 170).then(() => { if (now === t) next(t, true) }, (e: Error) => { if (now === t) next(t, false, e.message === 'none') })
    return
  }
  call('song.fetch', { id: t.free, url: freeUrl(t.free) }).catch((e: Error) => {
    if (now !== t) return
    if (e.message !== 'full') return next(t, false)
    now = undefined; done = []; failed = refused = 0
    put([])
    set({ part: 0, wait: '' })
    say(tooFull('downloading'))
  })
}

function next(t: Coming, ok: boolean, never = false) {
  now = undefined
  // Without a connection the song is not to blame. It stays first in line.
  if (!ok && away()) return go()
  const name = nameOf(t)!, rest = get().list.filter(x => nameOf(x) !== name)
  // It gets a second chance after the others.
  if (!ok && !never && !again.has(name)) { again.add(name); put([...rest, t]); set({ part: 0 }); return void setTimeout(go, 2000) }
  again.delete(name)
  // Written down before it leaves the line, so closing Raag right now does not lose that someone asked for it.
  if (ok) { list(t); void save('kept', useLibrary.getState().kept).catch(() => {}) }
  if (!t.quiet) { if (ok) done.push(t); else if (never) refused++; else failed++ }
  put(rest)
  go()
}

function over() {
  if (done.length || failed || refused) say(refused && !failed ? `YouTube Music does not offer ${refused === 1 ? 'one of these songs' : `${refused} of these songs`} as a download` : failed ? `${plural(failed + refused, 'song')} could not be downloaded. Try again later` : done.length === 1 ? `“${done[0].title}” is saved on this ${thisDevice}` : `${plural(done.length, 'song')} are saved on this ${thisDevice}`)
  done = []; failed = refused = 0
}

/** Removed here a moment ago. YouTube's page needs a little longer to forget them. */
const gone = new Set<string>()
/** What YouTube's page says it has. It is right about its own songs: one whose time is up no longer plays, and one downloaded on its own page does. */
on('ytm.held', ({ songs, sure }: { songs: Held[]; sure: boolean }) => {
  const here = songs.filter(h => h.state === 'here' && !gone.has(h.track.videoId!)).map(h => h.track), names = new Set(here.map(t => t.videoId))
  for (const id of gone) if (!songs.some(h => h.track.videoId === id)) gone.delete(id)
  useLibrary.setState(s => {
    const stay = sure ? s.kept.filter(t => t.free || names.has(t.videoId)) : s.kept, have = new Set(stay.map(t => t.videoId)), fresh = here.filter(t => !have.has(t.videoId) && t.videoId !== now?.videoId)
    return stay.length === s.kept.length && !fresh.length ? s : { kept: [...fresh, ...stay] }
  })
})
useUI.subscribe((s, was) => { if (s.account.keeps !== was.account.keeps) go() })

/** Android puts Raag to sleep when nothing plays and nobody looks. Its shell keeps it awake while songs are on their way, so it has to know. */
let toldShell = ''
if (platform === 'android') useDownloads.subscribe(s => {
  const news = { left: s.list.filter(t => downloadable(t)).length, title: s.list.find(t => downloadable(t))?.title ?? '', part: Math.floor(s.part * 20) * 5, wait: s.wait }, text = JSON.stringify(news)
  if (text === toldShell) return
  toldShell = text
  void call('saving', news).catch(() => {})
})

on('song.kept', ({ id }: { id: string }) => { if (now?.free === id) next(now, true) })
on('song.failed', ({ id }: { id: string }) => { if (now?.free === id) next(now, false) })
on('song.part', ({ id, part }: { id: string; part: number }) => { if (now?.free === id) set({ part: part / 100 }) })
useAway.subscribe(go)
useSettings.subscribe((s, was) => { if (s.wifiDownloads !== was.wifiDownloads) go() })
;(globalThis.navigator as any)?.connection?.addEventListener?.('change', go)

/** Goes on with what was not finished when Raag closed. */
export async function restoreDownloads() {
  const left = await load<Coming[]>(KEY)
  if (left?.length) { const have = new Set(get().list.map(nameOf)); left.filter(t => isKept(t)).forEach(list); put([...get().list, ...left.filter(t => !have.has(nameOf(t)) && !isKept(t))]); go() }
}
