import { create } from 'zustand'
import { ytm } from '../lib/bridge'
import { load, save } from '../lib/db'
import { isLive, moreLike } from '../lib/free'
import { away } from '../lib/online'
import { mix } from '../lib/shuffle'
import { enough, KEEP, lastFinished, same, worth, type Heard, type Option } from '../lib/taste'
import type { Track } from '../lib/types'
import { useLibrary } from './library'
import { playsOffline, saved } from './offline'
import { useSettings } from './settings'

/* What was really heard on this device. It never leaves it. */
export const useTaste = create<{ heard: Heard[] }>(() => ({ heard: [] }))
const get = useTaste.getState, set = useTaste.setState
let loaded = false, timer = 0
/** Many songs make a long list, so it is written a moment after it changes, and at once when Raag is left. */
const write = () => { clearTimeout(timer); timer = 0; if (loaded) void save('heard', get().heard).catch(() => {}) }
export async function restoreTaste() {
  const old = await load<Heard[]>('heard')
  set(s => ({ heard: [...(Array.isArray(old) ? old : []), ...s.heard].slice(-KEEP) }))
  loaded = true
}
document.addEventListener('visibilitychange', () => { if (document.hidden && timer) write() })

/** Notes one song. `via` is the song that led Raag to it. */
export function note(t: Track, s: number, end: Heard['end'], by: Heard['by'], of?: number, via?: Track) {
  // A song that never started says nothing.
  if (isLive(t) || (s < 1 && end !== 'less')) return
  const { id, title, artist, album, art, kind } = t
  set(x => ({ heard: [...x.heard.slice(1 - KEEP), { id, title, artist, album, art, kind, of: Math.round(of || t.duration || 0) || undefined, s: Math.round(s), end, by, via: via && same(via), at: Date.now() }] }))
  if (!timer) timer = window.setTimeout(write, 4000)
}
/** Marking a song as liked takes back an earlier Less like this. */
useLibrary.subscribe((s, was) => {
  if (s.liked === was.liked || !s.liked[0] || s.liked[0] === was.liked[0]) return
  const key = same(s.liked[0])
  if (get().heard.some(h => h.end === 'less' && same(h) === key)) { set(x => ({ heard: x.heard.filter(h => h.end !== 'less' || same(h) !== key) })); if (!timer) timer = window.setTimeout(write, 4000) }
})
export function forgetTaste() { set({ heard: [] }); write() }

/** True when Raag may choose what comes next, and knows enough to do it well. */
let known: { of: Heard[]; yes: boolean } | undefined
export function smart(): boolean {
  if (!useSettings.getState().smart) return false
  const { heard } = get()
  if (known?.of !== heard) known = { of: heard, yes: enough(heard) }
  return known.yes
}

/** Songs to go on with. Without internet those are the ones on this device. */
export const alike = async (t: Track): Promise<Track[]> => (away() ? mix(saved(), t).slice(0, 50) : t.videoId ? ytm<Track[]>('radio', { videoId: t.videoId }) : moreLike(t))

/** A song from the notes as one that can play, if it still can. */
function playable(h: Heard): Track | undefined {
  const base = { id: h.id, title: h.title, artist: h.artist, album: h.album, art: h.art, duration: h.of, ...(h.kind && { kind: h.kind }) }
  if (h.id.startsWith('yt:')) return { ...base, videoId: h.id.slice(3) }
  if (/^(audius|archive):/.test(h.id)) return { ...base, free: h.id }
  return useLibrary.getState().device.find(d => d.id === h.id)
}

/** Songs that someone here likes: marked as liked, or heard to the end. The newest come first. */
function own(): Option[] {
  const { heard } = get(), out = new Map<string, Track>()
  for (const t of useLibrary.getState().liked) if (out.size < 60 && (t.videoId || t.localId || t.free)) out.set(same(t), t)
  for (let i = heard.length - 1; i >= 0 && out.size < 120; i--) { const h = heard[i]; if (worth(h) < 0.85 || out.has(same(h))) continue; const t = playable(h); if (t) out.set(same(h), t) }
  return [...out.values()].map(track => ({ track, through: [] }))
}

/** Everything that could come next: songs like the one that plays, songs like the last one that was finished, and songs of one's own. */
export async function gather(now: Track | undefined): Promise<Option[]> {
  const last = lastFinished(get().heard, Date.now()).map(playable).filter(t => !!t).filter(t => t.videoId || t.free?.startsWith('audius:'))
  const seeds = [...(now ? [now] : []), ...last.filter(t => t.id !== now?.id)].slice(0, 2)
  if (away()) return [...saved().map(track => ({ track, through: [] })), ...own()].filter(o => playsOffline(o.track))
  const lists = await Promise.allSettled(seeds.map(alike)), found = new Map<string, Option>()
  if (lists.length && lists.every(l => l.status === 'rejected')) throw (lists[0] as PromiseRejectedResult).reason
  lists.forEach((l, i) => { if (l.status === 'fulfilled') l.value.forEach((track, rank) => { const o = found.get(track.id); if (o) { o.through.push(seeds[i]); o.rank = Math.min(o.rank!, rank) } else found.set(track.id, { track, through: [seeds[i]], rank }) }) })
  return [...found.values(), ...own().filter(o => !found.has(o.track.id))]
}
