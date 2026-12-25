import { create } from 'zustand'
import { sizedArt } from '../lib/art'
import { call, on, ytm } from '../lib/bridge'
import { load, save } from '../lib/db'
import { savedCopy } from '../lib/match'
import type { Card, Track } from '../lib/types'
import { quality, useSettings } from './settings'
import { useLibrary } from './library'
import { resolve } from './matcher'
import { useUI } from './ui'

export type Repeat = 'off' | 'all' | 'one'
interface Player {
  queue: Track[]
  index: number
  status: 'idle' | 'loading' | 'playing' | 'paused'
  ad: boolean
  shuffle: boolean
  repeat: Repeat
  volume: number
  autoplay: boolean
  /** When to stop: a time, or the end of this song. */
  sleep: number | 'song' | null
}

export const usePlayer = create<Player>(() => ({ queue: [], index: -1, status: 'idle', ad: false, shuffle: false, repeat: 'off', volume: 1, autoplay: true, sleep: null }))
const get = usePlayer.getState, set = usePlayer.setState
export const current = (s: Player = get()): Track | undefined => s.queue[s.index]
export const useCurrent = () => usePlayer(current)

/* Position changes many times a second, so it lives outside React: sliders subscribe and draw it themselves. */
export const clock = { at: 0, of: 0 }
const ticks = new Set<() => void>()
export function onTick(fn: () => void) { ticks.add(fn); return () => { ticks.delete(fn) } }
function tick(at: number, of: number) { clock.at = at; clock.of = of; ticks.forEach(fn => fn()); drowse() }

/** Playing together with another device hooks in here (see link.ts). On its own, this device leads and nobody listens. */
export const others = {
  acted() {},
  leads: () => true,
  ended() {},
  /** The song stopped although nobody here asked for it. */
  stopped() {},
  /** Pressing play after that catches up with the others. True when it did. */
  rejoin: () => false,
}

let order: Track[] = []      // The queue before shuffling.
let attempt = 0              // Marks a load as stale once a newer one starts.
let cold = false             // Restored from last time, not loaded into a player yet.
let skips = 0

const shuffled = <T,>(list: T[]): T[] => {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

export function playAll(tracks: Track[], start = 0, from?: Card, shuffle = get().shuffle) {
  if (!tracks.length) return
  order = tracks
  let queue = tracks, index = start
  if (shuffle) {
    const first = start >= 0 ? tracks[start] : tracks[Math.floor(Math.random() * tracks.length)]
    queue = [first, ...shuffled(tracks.filter(t => t !== first))]
    index = 0
  }
  set({ queue, index: Math.max(0, index), shuffle })
  if (from) useLibrary.getState().visited(from)
  skips = 0
  void begin()
}

/** Plays one song, then keeps going with songs like it. */
export async function playSong(track: Track) {
  playAll([track], 0, undefined, false)
  if (!track.videoId) return
  try {
    const more = await ytm<Track[]>('radio', { videoId: track.videoId })
    if (current()?.id !== track.id) return
    const added = more.filter(t => t.id !== track.id)
    order = [track, ...added]
    set({ queue: order })
  } catch { /* The song itself still plays. */ }
}

/** The song as it should play now: from its copy on this device when there is one, or else from YouTube Music. */
function here(t: Track): Track {
  if (!t.videoId) return t
  const id = useSettings.getState().savedCopies ? savedCopy(t, useLibrary.getState().device)?.localId : undefined
  return id === t.localId ? t : { ...t, localId: id }
}

async function begin(at = 0) {
  const mine = ++attempt
  const wanted = current()
  if (!wanted) return
  cold = false
  set({ status: 'loading', ad: false })
  tick(at, wanted.duration ?? 0)
  others.acted()
  try {
    let track = here(await resolve(wanted))
    if (mine !== attempt) return
    if (track !== wanted) set(s => ({ queue: s.queue.map((t, i) => (i === s.index ? track : t)) }))
    if (track.localId) {
      void ytm('pause').catch(() => {})
      try { await call('device.load', { id: track.localId, at }) } catch (e) {
        if (!track.videoId || mine !== attempt) throw e
        const online = track = { ...track, localId: undefined }      // The copy is gone: stream it.
        set(s => ({ queue: s.queue.map((t, i) => (i === s.index ? online : t)) }))
        await ytm('load', { videoId: online.videoId, at, quality: quality() })
      }
    } else if (track.videoId) {
      void call('device.pause').catch(() => {})
      await ytm('load', { videoId: track.videoId, at, quality: quality() })
    } else return skipOver(`No match for “${track.title}”`)
    if (mine !== attempt) return
    useLibrary.getState().played(track)
    announce()
    const following = get().queue[get().index + 1]
    if (following && !following.videoId && !following.localId && !following.missing) {
      const ready = await resolve(following).catch(() => following)
      set(s => ({ queue: s.queue.map(t => (t === following ? ready : t)) }))
    }
  } catch (e) {
    if (mine === attempt) skipOver((e as Error).message, false)
  }
}

function skipOver(why: string, advance = true) {
  useUI.getState().say(why)
  if (advance && others.leads() && ++skips < 4 && get().index < get().queue.length - 1) { set(s => ({ index: s.index + 1 })); void begin() }
  else set({ status: 'paused' })
}

export function toggle() {
  if (others.rejoin()) return
  const s = get(), track = current(s)
  if (!track) return
  if (cold || s.status === 'idle') return void begin(clock.at)
  const playing = s.status === 'playing' || s.status === 'loading'
  set({ status: playing ? 'paused' : 'playing' })
  const verb = playing ? 'pause' : 'play'
  void (track.localId ? call('device.' + verb) : ytm(verb)).catch(e => useUI.getState().say(e.message))
  others.acted()
  announce()
}

export async function next(auto = false) {
  const s = get()
  if (auto && s.sleep === 'song') { set({ sleep: null, status: 'paused' }); tick(0, clock.of); cold = true; others.acted(); return announce() }
  if (auto && s.repeat === 'one') return void begin()
  if (s.index < s.queue.length - 1) { set({ index: s.index + 1 }); return void begin() }
  if (s.repeat === 'all') { set({ index: 0 }); return void begin() }
  const last = current(s)
  if (s.autoplay && last?.videoId) {
    try {
      const have = new Set(s.queue.map(t => t.id))
      const more = (await ytm<Track[]>('radio', { videoId: last.videoId })).filter(t => !have.has(t.id))
      if (more.length) { order = [...order, ...more]; set({ queue: [...s.queue, ...more], index: s.index + 1 }); return void begin() }
    } catch { /* Fall through and stop. */ }
  }
  set({ status: 'paused' }); tick(0, clock.of); cold = true
  others.acted()
}

/** The button first goes back to the start of a song. A swipe always goes to the one before. */
export function previous(swiped = false) {
  if ((clock.at > 4 && !swiped) || get().index <= 0) return seek(0)
  set(s => ({ index: s.index - 1 }))
  void begin()
}

export function jump(index: number) { skips = 0; set({ index }); void begin() }

export function seek(at: number) {
  tick(at, clock.of)
  const track = current()
  others.acted()
  if (!track || cold) return
  void (track.localId ? call('device.seek', { at }) : ytm('seek', { at })).catch(() => {})
  announce()
}

let volumeTimer = 0
export function setVolume(value: number) {
  set({ volume: value })
  clearTimeout(volumeTimer)
  volumeTimer = window.setTimeout(() => { void ytm('volume', { value }).catch(() => {}); void call('device.volume', { value }).catch(() => {}) }, 40)
}

/* Sleep timer. The song's own clock drives it, because Android slows other timers down while Raag is in the background. */
export const sleepIn = (minutes: number) => set({ sleep: Date.now() + minutes * 60_000 })
export const sleepAfterSong = () => set({ sleep: 'song' })
export const stayAwake = () => set({ sleep: null })
let fading = false
function drowse() {
  const { sleep, status, volume } = get()
  const left = typeof sleep === 'number' && status === 'playing' ? sleep - Date.now() : Infinity
  const send = (value: number) => { void ytm('volume', { value }).catch(() => {}); void call('device.volume', { value }).catch(() => {}) }
  if (left > 8000) { if (fading) { fading = false; send(volume) } return }
  fading = true
  if (left > 0) return send(volume * Math.max(0.05, left / 8000))      // Fade out instead of stopping short.
  set({ sleep: null })
  toggle()
  fading = false
  setTimeout(() => send(get().volume), 600)
}

export function toggleShuffle() {
  const s = get(), now = current(s)
  if (!now) return set({ shuffle: !s.shuffle })
  if (s.shuffle) set({ shuffle: false, queue: order.length ? order : s.queue, index: Math.max(0, order.findIndex(t => t.id === now.id)) })
  else { order = s.queue; set({ shuffle: true, queue: [now, ...shuffled(s.queue.filter(t => t !== now))], index: 0 }) }
}

export const cycleRepeat = () => set(s => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' }))

export function playNext(track: Track) {
  if (!current()) return playAll([track])
  set(s => ({ queue: [...s.queue.slice(0, s.index + 1), track, ...s.queue.slice(s.index + 1)] }))
  order = [...order, track]
}

export function dropFromQueue(index: number) {
  if (index === get().index) return
  set(s => ({ queue: s.queue.filter((_, i) => i !== index), index: index < s.index ? s.index - 1 : s.index }))
}

/** The same song on every device, whichever copy of it each one plays. */
export const songKey = (t?: Track) => (t ? `${t.title}|${t.artist}` : '')

/** Takes over a queue from another device: to play it now, or to have it ready where it was left. */
export function adopt(theirs: Track[], index: number, at: number, play: boolean) {
  // Keep what this device already knows about these songs, such as its own copy of a file.
  const known = new Map(get().queue.map(t => [songKey(t), t])), queue = theirs.map(t => known.get(songKey(t)) ?? t)
  const now = current(), same = !cold && get().status !== 'idle' && !!now && songKey(now) === songKey(queue[index])
  order = queue
  skips = 0
  if (same) {
    const on = get().status === 'playing' || get().status === 'loading'
    set({ queue, index })
    if (on !== play) {
      set({ status: play ? 'playing' : 'paused' })
      void (now.localId ? call('device.' + (play ? 'play' : 'pause')) : ytm(play ? 'play' : 'pause')).catch(() => {})
    }
    if (!play || Math.abs(clock.at - at) > 0.6) { tick(at, clock.of); void (now.localId ? call('device.seek', { at }) : ytm('seek', { at })).catch(() => {}) }
    return announce()
  }
  set({ queue, index })
  if (play) return void begin(at)
  attempt++
  if (get().status === 'playing' || get().status === 'loading') { void ytm('pause').catch(() => {}); void call('device.pause').catch(() => {}) }
  cold = true
  set({ status: queue.length ? 'paused' : 'idle', ad: false })
  tick(at, current()?.duration ?? 0)
  makeReady()
}

/** Puts the current song in the player without starting it, so the first press of play is quick. */
function makeReady() {
  const t = current()
  if (t?.videoId && !t.localId) void ytm('load', { videoId: t.videoId, at: clock.at, play: false }).catch(() => {})
}

/** Tells macOS or Android what is playing, for media keys and the lock screen. */
function announce() {
  const t = current()
  if (!t) return
  const s = get()
  void call('nowPlaying', { title: t.title, artist: t.artist, album: t.album ?? '', art: sizedArt(t.art, 512) ?? '', at: clock.at, of: clock.of || t.duration || 0, playing: s.status === 'playing' || s.status === 'loading' }).catch(() => {})
}

/** YouTube Music stopped the song because Raag left the screen. Say so once, when there is someone to read it. */
let stopped = false, told = false
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !stopped) return
  stopped = false
  if (told) return
  told = true
  if (!useUI.getState().account.premium) useUI.getState().say('YouTube Music stops in the background without Premium. Songs saved on this phone keep playing.')
})

function heard(state: string, ad: boolean) {
  const before = get().status
  if (state === 'ended') { if (!ad) { if (others.leads()) void next(true); else others.ended() } return }
  if (state === 'paused' && document.hidden && (before === 'playing' || before === 'loading') && !current()?.localId) stopped = true
  const status = state === 'playing' ? 'playing' : state === 'paused' ? 'paused' : state === 'loading' ? 'loading' : before
  if (status === 'playing') skips = 0
  if (status === 'paused' && (before === 'playing' || (before === 'loading' && document.hidden)) && !ad) others.stopped()
  if (status !== before || ad !== get().ad) { set({ status, ad }); announce() }
}

/** Opens YouTube Music's own page while an ad plays, and comes back when the ad is over. */
let showingAd = false
export function showAd() {
  showingAd = true
  call('ytm.show', { signIn: false }).catch(() => { showingAd = false })
}
on('ytm.state', e => {
  if (showingAd && !e.ad) { showingAd = false; void call('ytm.hide').catch(() => {}) }
  const t = current()
  if (t?.videoId && !t.localId && !cold && e.videoId === t.videoId) heard(e.state, e.ad)
})
on('ytm.time', e => { const t = current(); if (t?.videoId === e.videoId && !t?.localId) tick(e.at, e.of) })
on('ytm.error', e => { if (!cold && current()?.videoId === e.videoId) skipOver(`“${current()!.title}” cannot be played on YouTube Music`) })
on('device.state', e => { const t = current(); if (t?.localId && e.id === t.localId && !cold) heard(e.state, false) })
on('device.time', e => { if (current()?.localId === e.id) tick(e.at, e.of) })
on('command', ({ name, at }) => {
  const s = get().status, playing = s === 'playing' || s === 'loading'
  if (name === 'toggle' || (name === 'play' && !playing) || (name === 'pause' && playing)) toggle()
  else if (name === 'next') void next()
  else if (name === 'previous') previous()
  else if (name === 'seek') seek(at)
})

/* Have the start of the next song ready, so moving on to it is quick. */
let prepareTimer = 0, prepared = ''
usePlayer.subscribe(s => {
  const id = s.status === 'playing' && !s.ad && !useSettings.getState().saver ? s.queue[s.index + 1]?.videoId ?? '' : ''
  const pair = `${s.queue[s.index]?.id}>${id}`
  if (!id || pair === prepared) return
  prepared = pair
  clearTimeout(prepareTimer)
  prepareTimer = window.setTimeout(() => void ytm('prepare', { videoId: id }).catch(() => {}), 1500)
})

/* Remember the queue between launches. */
let saveTimer = 0
usePlayer.subscribe((s, b) => {
  if (s.queue === b.queue && s.index === b.index && s.repeat === b.repeat && s.volume === b.volume && s.autoplay === b.autoplay && s.status === b.status) return
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    const from = Math.max(0, s.index - 50)
    void save('player', { queue: s.queue.slice(from, from + 500), index: s.index - from, repeat: s.repeat, volume: s.volume, autoplay: s.autoplay, at: clock.at })
  }, 800)
})

export async function restorePlayer() {
  const p = await load<Player & { at: number }>('player')
  if (!p || get().queue.length) return
  order = p.queue
  cold = true
  set({ queue: p.queue, index: p.index, repeat: p.repeat, volume: p.volume, autoplay: p.autoplay, status: p.queue.length ? 'paused' : 'idle' })
  tick(p.at ?? 0, current()?.duration ?? 0)
  if (p.volume !== 1) setVolume(p.volume)
  makeReady()
}
