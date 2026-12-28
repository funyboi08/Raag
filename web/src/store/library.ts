import { create } from 'zustand'
import { call, on, platform } from '../lib/bridge'
import { load, save } from '../lib/db'
import { opensForAll } from '../lib/lastHome'
import { hash } from '../lib/text'
import type { Card, Found, ImportedList, Playlist, Track } from '../lib/types'
import { useUI } from './ui'

interface Saved { playlists: Playlist[]; liked: Track[]; recents: Track[]; places: Card[]; searches: Found[]; /** Songs that play from this device: free ones that Raag saved, and the ones YouTube Music downloaded for a Premium account. */ kept: Track[] }
interface Library extends Saved {
  loaded: boolean
  device: Track[]
  scanning: boolean
  restore(): Promise<void>
  create(name: string, tracks?: Track[]): Playlist
  keep(list: ImportedList): Playlist
  edit(id: string, change: (p: Playlist) => Playlist): void
  remove(id: string): void
  addTo(id: string, tracks: Track[]): number
  like(track: Track): boolean
  played(track: Track): void
  visited(card: Card): void
  /** Something opened from Search, or words that were looked for. The newest comes first, and nothing is listed twice. */
  searched(found: Found): void
  /** Takes one search away, or all of them. */
  unsearch(id?: string): void
  /** Drops the shortcuts to an account's own playlists. What was saved in Raag stays. */
  leaveAccount(): void
  replaceTrack(oldId: string, track: Track): void
  scanDevice(pick: boolean): Promise<void>
}

const KEYS = ['playlists', 'liked', 'recents', 'places', 'searches', 'kept'] as const

/** Raag 1.0 on Android kept the library elsewhere. Copy it in once, and never over something newer. */
async function bringOver() {
  if (platform !== 'android') return
  try {
    const old = await call<string>('library.old', {}, 10)
    if (!old) return
    const { kv, home } = JSON.parse(old) as { kv: Record<string, unknown>; home: string | null }
    for (const [key, value] of Object.entries(kv)) if ((await load(key)) === undefined) await save(key, value)
    if (home && !localStorage.getItem('raag.home')) localStorage.setItem('raag.home', home)
    await call('library.moved')
  } catch { /* It is still in its old place, and the next launch tries again. */ }
}

export const useLibrary = create<Library>((set, get) => ({
  loaded: false, playlists: [], liked: [], recents: [], places: [], searches: [], kept: [], device: [], scanning: false,
  async restore() {
    try {
      await bringOver()
      const values = await Promise.all(KEYS.map(k => load<any[]>(k)))
      set(Object.fromEntries(KEYS.map((k, i) => [k, values[i] ?? []])) as unknown as Saved)
    } finally { set({ loaded: true }) }
    call<Track[]>('device.list').then(device => set({ device }), () => {})
    // The songs themselves are files that the shell keeps. List only the ones it still has.
    const { kept } = get()
    const files = kept.filter(t => t.free)
    if (files.length) call<string[]>('songs.have', { ids: files.map(t => t.free) }).then(have => { if (Array.isArray(have) && have.length < files.length) { const there = new Set(have); set(s => ({ kept: s.kept.filter(t => !t.free || there.has(t.free)) })) } }, () => {})
  },
  create(name, tracks = []) {
    const p: Playlist = { id: hash(name + Date.now()), name, from: 'raag', tracks, createdAt: Date.now() }
    set(s => ({ playlists: [p, ...s.playlists] }))
    return p
  },
  keep(list) {
    const p: Playlist = { id: hash(list.name + Date.now()), name: list.name, from: list.from, art: list.art, tracks: list.tracks, sourceUrl: list.sourceUrl, createdAt: Date.now() }
    set(s => ({ playlists: [p, ...s.playlists] }))
    return p
  },
  edit(id, change) { set(s => ({ playlists: s.playlists.map(p => (p.id === id ? change(p) : p)) })) },
  remove(id) { set(s => ({ playlists: s.playlists.filter(p => p.id !== id), places: s.places.filter(c => c.id !== 'raag:' + id), searches: s.searches.filter(f => f.id !== 'raag:' + id) })) },
  addTo(id, tracks) {
    const have = new Set(get().playlists.find(p => p.id === id)?.tracks.map(t => t.id))
    const fresh = tracks.filter(t => !have.has(t.id))
    if (fresh.length) get().edit(id, p => ({ ...p, tracks: [...p.tracks, ...fresh] }))
    return fresh.length
  },
  like(track) {
    const liked = get().liked.some(t => t.id === track.id)
    set(s => ({ liked: liked ? s.liked.filter(t => t.id !== track.id) : [track, ...s.liked] }))
    return !liked
  },
  played(track) { set(s => ({ recents: [track, ...s.recents.filter(t => t.id !== track.id)].slice(0, 60) })) },
  visited(card) { set(s => ({ places: [card, ...s.places.filter(c => c.id !== card.id)].slice(0, 20) })) },
  searched(found) { set(s => ({ searches: [found, ...s.searches.filter(f => f.id !== found.id)].slice(0, 50) })) },
  unsearch(id) { set(s => ({ searches: id ? s.searches.filter(f => f.id !== id) : [] })) },
  leaveAccount() {
    const stays = (f: Found) => f.kind === 'words' || opensForAll(f)
    set(s => (s.places.every(opensForAll) && s.searches.every(stays) ? s : { places: s.places.filter(opensForAll), searches: s.searches.filter(stays) }))
  },
  replaceTrack(oldId, track) {
    const swap = (list: Track[]) => (list.some(t => t.id === oldId) ? list.map(t => (t.id === oldId ? track : t)) : list)
    set(s => ({ playlists: s.playlists.map(p => { const tracks = swap(p.tracks); return tracks === p.tracks ? p : { ...p, tracks } }), liked: swap(s.liked), recents: swap(s.recents) }))
  },
  async scanDevice(pick) {
    set({ scanning: true })
    try { set({ device: await call<Track[]>('device.scan', { pick }, 600) }) } finally { set({ scanning: false }) }
  },
}))

let timer = 0
const dirty = new Set<(typeof KEYS)[number]>()
useLibrary.subscribe((s, before) => {
  if (!before.loaded) return
  for (const k of KEYS) if (s[k] !== before[k]) dirty.add(k)
  if (!dirty.size) return
  clearTimeout(timer)
  timer = window.setTimeout(() => { for (const k of dirty) void save(k, useLibrary.getState()[k]); dirty.clear() }, 400)
})
on('device.changed', (device: Track[]) => useLibrary.setState({ device }))
on('download.done', (d: { ok: boolean; title: string }) => useUI.getState().say(d.ok ? `${d.title} is saved on this phone` : `${d.title} could not be downloaded`))
