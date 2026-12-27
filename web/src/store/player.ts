import { create } from 'zustand'
import { sizedArt } from '../lib/art'
import { call, on, platform, ytm } from '../lib/bridge'
import { load, save } from '../lib/db'
import { freeUrl, isLive, moreLike, sourceOf } from '../lib/free'
import { savedCopy } from '../lib/match'
import { mix } from '../lib/shuffle'
import { away } from '../lib/online'
import { ready, type Card, type Track } from '../lib/types'
import { quality, useSettings } from './settings'
import { useLibrary } from './library'
import { resolve } from './matcher'
import { canPlay, isKept, keepSong, playsOffline, saved } from './offline'
import { useUI } from './ui'

export type Repeat = 'off' | 'all' | 'one'
interface Player {
  queue: Track[]
  index: number
  status: 'idle' | 'loading' | 'playing' | 'paused'
  ad: boolean
  /** The site this song comes from takes long to send it. */
  slow: boolean
  shuffle: boolean
  repeat: Repeat
  volume: number
  autoplay: boolean
  /** When to stop: a time, or the end of this song. */
  sleep: number | 'song' | null
}

export const usePlayer = create<Player>(() => ({ queue: [], index: -1, status: 'idle', ad: false, slow: false, shuffle: false, repeat: 'off', volume: 1, autoplay: true, sleep: null }))
const get = usePlayer.getState, set = usePlayer.setState
export const current = (s: Player = get()): Track | undefined => s.queue[s.index]
export const useCurrent = () => usePlayer(current)
/** The name of a song in Raag's own player, which has files and free music. YouTube Music's songs have none. */
export const ownPlayer = (t?: Track) => t?.localId ?? t?.free

/* Position changes many times a second, so it lives outside React: sliders subscribe and draw it themselves. */
export const clock = { at: 0, of: 0 }
const ticks = new Set<() => void>()
export function onTick(fn: () => void) { ticks.add(fn); return () => { ticks.delete(fn) } }
function tick(at: number, of: number) {
  clock.at = at; clock.of = of
  if (awaitingPlay && at > retryStartAt + 0.15) confirmPlaying()
  ticks.forEach(fn => fn()); drowse(); setBeat()
}

/* Nobody sees the time while Raag is hidden, so the players then report it less often. A song that has yet to start, the last moments of the sleep timer, and playing together still need it twice a second. */
let brisk = true
export function setBeat() {
  const { sleep } = get(), want = !isAppHidden() || awaitingPlay || get().status === 'loading' || others.close() || (typeof sleep === 'number' && sleep - Date.now() < 20_000)
  if (want === brisk) return
  brisk = want
  const ms = want ? 500 : 5000
  void call('device.beat', { ms }).catch(() => {})
  void ytm('beat', { ms }).catch(() => {})
}
on('ytm.ready', () => { if (!brisk) void ytm('beat', { ms: 5000 }).catch(() => {}) })

/* How many seconds of this song were really heard. Moving about in it does not count, and neither does an ad. */
export let listened = 0
let lastTick = 0, asked = false
function hear(at: number) {
  const now = Date.now(), more = at - clock.at, s = get()
  if (s.status === 'playing' && !s.ad && more > 0 && more < (now - lastTick) / 1000 + 1.5) listened += more
  lastTick = now
  const track = current(s)
  // Half a minute shows that someone wants this song. Raag then keeps it, if it is free.
  if (listened >= 30 && !asked && track?.free) { asked = true; keepSong(track) }
}

/** Playing together with another device hooks in here (see link.ts). On its own, this device leads and nobody listens. */
export const others = {
  acted() {},
  leads: () => true,
  /** Another device plays the same song right now. */
  close: () => false,
  ended() {},
  /** The song stopped although nobody here asked for it. */
  stopped() {},
  /** Pressing play after that catches up with the others. True when it did. */
  rejoin: () => false,
}

let order: Track[] = []      // The queue before shuffling.
/** Where each of these songs is in the list's own order. Kept and shared next to a shuffled queue, so shuffle can be turned off again. */
export const placesOf = (part: Track[]) => { const at = new Map(order.map((t, i) => [t, i])); return part.map((t, i) => at.get(t) ?? 1e6 + i) }
const inOrder = (queue: Track[], places: unknown): Track[] =>
  Array.isArray(places) && places.length === queue.length && places.every(n => typeof n === 'number') ? queue.map((t, i) => ({ t, n: places[i] as number })).sort((a, b) => a.n - b.n).map(x => x.t) : queue
let attempt = 0              // Marks a load as stale once a newer one starts.
let cold = false             // Restored from last time, not loaded into a player yet.
let skips = 0
let nativeHidden = false     // True when Android puts the app off screen while keeping its web view awake.
const screenListeners = new Set<(visible: boolean) => void>()
export const isAppHidden = () => (typeof document !== 'undefined' && document.hidden) || nativeHidden
export function onScreenReturn(fn: () => void) {
  const wrap = (v: boolean) => { if (v) fn() }
  screenListeners.add(wrap)
  return () => { screenListeners.delete(wrap) }
}
on('screen', (visible: boolean) => {
  const was = nativeHidden
  nativeHidden = !visible
  shown()
  if (was && visible) screenListeners.forEach(fn => fn(true))
})

/** Nothing on the page needs to move while nobody can see it. */
function shown() { document.documentElement.toggleAttribute?.('data-hidden', isAppHidden()); setBeat() }
document.addEventListener('visibilitychange', shown)

let retryTimer = 0
let awaitingPlay = false
let playerLoading = false
let retryStartAt = 0
let retried = false
let loading = false          // True while begin() is awaiting resolve or player load.
function clearRetry(resetRetried = false) {
  clearTimeout(retryTimer)
  retryTimer = 0
  awaitingPlay = false
  playerLoading = false
  if (resetRetried) retried = false
}
function confirmPlaying() {
  if (!awaitingPlay && !retried) return
  clearRetry(true)
  announce()
}
function giveUp() {
  clearRetry(true)
  attempt++
  loading = false
  cold = true
  set({ status: 'paused', ad: false, slow: false })
  const now = current()
  if (now) void (ownPlayer(now) ? call('device.pause') : ytm('pause')).catch(() => {})
  announce()
}
function armRetry(track: Track, ms = 4500) {
  clearTimeout(retryTimer)
  awaitingPlay = true
  setBeat()
  retryStartAt = clock.at
  const id = track.id
  retryTimer = window.setTimeout(() => {
    retryTimer = 0
    if (!awaitingPlay || current()?.id !== id) return
    const s = get()
    if (s.ad) { clearRetry(true); return }
    if (s.status !== 'playing' && s.status !== 'loading') { clearRetry(false); return }
    if (!retried) {
      retried = true
      playerLoading = false
      void begin(clock.at, true)
      armRetry(track, 20_000)
    } else {
      giveUp()
    }
  }, ms)
}

/** Puts a newer version of a song in its place, such as one with its match, in the queue and in the list's own order. */
function swap(was: Track, now: Track) {
  if (was === now) return
  order = order.map(t => (t === was ? now : t))
  set(s => ({ queue: s.queue.map(t => (t === was ? now : t)) }))
}

/** The next song after this place that can play now, or the one before it. Without internet that leaves some out. */
function near(index: number, step: 1 | -1, queue = get().queue): number {
  for (let i = index + step; i >= 0 && i < queue.length; i += step) if (!away() || playsOffline(queue[i])) return i
  return -1
}

/**
 * Plays a list. `start` is the song that was pressed, or below 0 for the list's own Play button: that begins at the top, or
 * anywhere when shuffle is on. Shuffle itself only changes when someone presses it. `mixed` false keeps this list in order.
 */
export function playAll(tracks: Track[], start = 0, from?: Card, mixed = get().shuffle) {
  if (!tracks.length) return
  if (start >= 0 ? !canPlay(tracks[start]) : near(-1, 1, tracks) < 0) { if (start < 0) useUI.getState().say('None of these play without internet'); return }
  order = tracks
  let queue = tracks, index = start >= 0 ? start : near(-1, 1, tracks)
  if (mixed) {
    const any = away() ? tracks.filter(playsOffline) : tracks
    const first = start >= 0 ? tracks[start] : any[Math.floor(Math.random() * any.length)]
    queue = [first, ...mix(without(tracks, first), first)]
    index = 0
  }
  set({ queue, index })
  if (from) useLibrary.getState().visited(from)
  skips = 0
  void begin()
}
/** The list with one song taken out, once. */
const without = (list: Track[], t: Track) => { const i = list.indexOf(t); return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)] }

/** Songs to go on with. Without internet those are the ones on this device. */
const alike = async (t: Track) => (away() ? mix(saved(), t).slice(0, 50) : t.videoId ? ytm<Track[]>('radio', { videoId: t.videoId }) : moreLike(t))

/** Plays one song, then keeps going with songs like it. */
export async function playSong(track: Track) {
  if (!canPlay(track)) return
  playAll([track], 0, undefined, false)
  if (!track.videoId && !track.free) return
  try {
    const more = await alike(track)
    if (current()?.id !== track.id) return
    const added = more.filter(t => t.id !== track.id)
    order = [...order, ...added]
    set(s => ({ queue: [...s.queue, ...added] }))
  } catch { /* The song itself still plays. */ }
}

/** The song as it should play now: from its copy on this device when there is one, or else from YouTube Music. */
function here(t: Track): Track {
  if (!t.videoId) return t
  const id = useSettings.getState().savedCopies || away() ? savedCopy(t, useLibrary.getState().device)?.localId : undefined
  return id === t.localId ? t : { ...t, localId: id }
}

async function begin(at = 0, retrying = false) {
  const mine = ++attempt
  const wanted = current()
  if (!wanted) return
  cold = false
  loading = true
  if (!retrying) { clearRetry(true); listened = 0 }
  else { clearTimeout(retryTimer); retryTimer = 0 }
  lastTick = Date.now(); asked = false
  set({ status: 'loading', ad: false, slow: false })
  tick(at, wanted.duration ?? 0)
  if (away() && !playsOffline(wanted)) { cold = true; return skipOver(`“${wanted.title}” needs internet`, false) }
  others.acted()
  announce()
  try {
    let track = here(await resolve(wanted))
    if (mine !== attempt) return
    swap(wanted, track)
    if (track.localId) {
      void ytm('pause').catch(() => {})
      try { await call('device.load', { id: track.localId, at }) } catch (e) {
        if (!track.videoId || mine !== attempt) throw e
        const copy = track, online = track = { ...track, localId: undefined }      // The copy is gone: stream it.
        swap(copy, online)
        await ytm('load', { videoId: online.videoId, at, quality: quality() })
      }
    } else if (track.free) {
      const url = freeUrl(track.free)
      if (!url) return skipOver(`“${track.title}” is no longer there`)
      void ytm('pause').catch(() => {})
      await call('device.load', { id: track.free, url, at: isLive(track) ? 0 : at })
      setTimeout(() => { if (mine === attempt && get().status === 'loading') set({ slow: true }) }, 6000)
    } else if (track.videoId) {
      void call('device.pause').catch(() => {})
      await ytm('load', { videoId: track.videoId, at, quality: quality() })
    } else return skipOver(`No match for “${track.title}”`)
    if (mine !== attempt) {
      if (get().status === 'paused') void (ownPlayer(track) ? call('device.pause') : ytm('pause')).catch(() => {})
      return
    }
    loading = false
    useLibrary.getState().played(track)
    announce()
    const following = get().queue[get().index + 1]
    if (following && !ready(following) && !following.missing && !away()) {
      swap(following, await resolve(following).catch(() => following))
    }
  } catch (e) {
    if (mine === attempt) { loading = false; skipOver((e as Error).message, false) }
  }
}

function skipOver(why: string, advance = true) {
  clearRetry(true)
  loading = false
  useUI.getState().say(why)
  const on = near(get().index, 1)
  if (advance && others.leads() && ++skips < 4 && on >= 0) { set({ index: on }); void begin() }
  else { if (ownPlayer(current())) cold = true; set({ status: 'paused' }); announce() }      // Pressing play then loads it again.
}

/** Always makes the real player play, whatever status Raag believes. */
export function play() {
  if (others.rejoin()) return
  const s = get(), track = current(s)
  if (!track) return
  if (s.ad && !ownPlayer(track)) {
    clearRetry(true)
    const wasPlaying = s.status === 'playing'
    if (!wasPlaying) set({ status: 'playing' })
    void ytm('play').catch(e => useUI.getState().say(e.message))
    if (!wasPlaying) others.acted()
    announce()
    return
  }
  if (cold || s.status === 'idle') { retried = true; playerLoading = false; void begin(clock.at, true); armRetry(track, 20_000); return }
  const alreadyLoading = s.status === 'loading' && playerLoading
  set({ status: 'playing' })
  retried = false
  armRetry(track, alreadyLoading ? 20_000 : 4500)
  void (ownPlayer(track) ? call('device.play') : ytm('play')).catch(e => useUI.getState().say(e.message))
  others.acted()
  announce()
}

/** Always pauses the real player, whatever status Raag believes. */
export function pause() {
  clearRetry(true)
  const wasLoading = loading
  attempt++
  loading = false
  if (wasLoading) cold = true
  const s = get(), track = current(s)
  if (!track) return
  const wasPlaying = s.status === 'playing' || s.status === 'loading'
  set({ status: 'paused', slow: false })
  void (ownPlayer(track) ? call('device.pause') : ytm('pause')).catch(e => useUI.getState().say(e.message))
  if (wasPlaying) others.acted()
  announce()
}

export function toggle() {
  if (others.rejoin()) return
  const s = get(), track = current(s)
  if (!track) return
  if (cold || s.status === 'idle') return play()
  const playing = s.status === 'playing' || s.status === 'loading'
  if (playing) pause()
  else play()
}

export async function next(auto = false) {
  const s = get()
  if (auto && s.sleep === 'song') { set({ sleep: null, status: 'paused' }); tick(0, clock.of); cold = true; others.acted(); return announce() }
  if (auto && s.repeat === 'one') return void begin()
  const on = near(s.index, 1)
  if (on >= 0) { set({ index: on }); return void begin() }
  if (s.repeat === 'all') {
    // Every round gets a new order, which does not begin with the song that just ended.
    const queue = s.shuffle ? mix(s.queue, current(s)) : s.queue, first = near(-1, 1, queue)
    if (first >= 0) { set({ queue, index: first }); return void begin() }
  }
  const last = current(s)
  if (s.autoplay && last && (last.videoId || last.free || away())) {
    try {
      const have = new Set(s.queue.map(t => t.id))
      const more = (await alike(last)).filter(t => !have.has(t.id))
      if (more.length) { order = [...order, ...more]; set({ queue: [...s.queue, ...more], index: s.index + 1 }); return void begin() }
    } catch { /* Fall through and stop. */ }
  }
  set({ status: 'paused' }); tick(0, clock.of); cold = true
  others.acted()
}

/** The button first goes back to the start of a song. A swipe always goes to the one before. */
export function previous(swiped = false) {
  const back = near(get().index, -1)
  if ((clock.at > 4 && !swiped && !isLive(current())) || back < 0) return seek(0)
  set({ index: back })
  void begin()
}

export function jump(index: number) { if (!canPlay(get().queue[index])) return; skips = 0; set({ index }); void begin() }

export function seek(at: number) {
  const track = current()
  if (isLive(track)) return
  tick(at, clock.of)
  others.acted()
  if (!track || cold) return
  void (ownPlayer(track) ? call('device.seek', { at }) : ytm('seek', { at })).catch(() => {})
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

/** One switch for all of Raag. It never starts, stops or changes the song that plays. */
export function toggleShuffle() {
  const s = get(), now = current(s)
  if (!now) return set({ shuffle: !s.shuffle })
  if (s.shuffle) {
    // On from this song, in the list's own order.
    const index = order.indexOf(now)
    return set(index < 0 ? { shuffle: false } : { shuffle: false, queue: order, index })
  }
  // The song that plays goes on, and so does everything before it. Only what comes next is mixed.
  order = s.queue
  set({ shuffle: true, queue: [...s.queue.slice(0, s.index + 1), ...mix(s.queue.slice(s.index + 1), now)] })
}

export const cycleRepeat = () => set(s => ({ repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' }))

export function playNext(track: Track) {
  const now = current()
  if (!now) return playAll([track])
  const added = { ...track }, at = order.indexOf(now)      // A song can be in the list twice. Each has to be found again.
  order = [...order.slice(0, at + 1), added, ...order.slice(at + 1)]
  set(s => ({ queue: [...s.queue.slice(0, s.index + 1), added, ...s.queue.slice(s.index + 1)] }))
}

export function dropFromQueue(index: number) {
  if (index === get().index) return
  order = without(order, get().queue[index])
  set(s => ({ queue: s.queue.filter((_, i) => i !== index), index: index < s.index ? s.index - 1 : s.index }))
}

/** The same song on every device, whichever copy of it each one plays. */
export const songKey = (t?: Track) => (t ? `${t.title}|${t.artist}` : '')

/** Takes over a queue from another device: to play it now, or to have it ready where it was left. */
export function adopt(theirs: Track[], index: number, at: number, play: boolean, places?: unknown) {
  // Keep what this device already knows about these songs, such as its own copy of a file.
  const known = new Map(get().queue.map(t => [songKey(t), t])), queue = theirs.map(t => known.get(songKey(t)) ?? t)
  const now = current(), same = !cold && get().status !== 'idle' && !!now && songKey(now) === songKey(queue[index])
  order = inOrder(queue, places)
  skips = 0
  if (same) {
    const on = get().status === 'playing' || get().status === 'loading'
    set({ queue, index })
    if (on !== play) {
      set({ status: play ? 'playing' : 'paused' })
      void (ownPlayer(now) ? call('device.' + (play ? 'play' : 'pause')) : ytm(play ? 'play' : 'pause')).catch(() => {})
    }
    if (!isLive(now) && (!play || Math.abs(clock.at - at) > 0.6)) { tick(at, clock.of); void (ownPlayer(now) ? call('device.seek', { at }) : ytm('seek', { at })).catch(() => {}) }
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
  void call('nowPlaying', { title: t.title, artist: t.artist, album: t.album ?? '', art: sizedArt(t.art, 512) ?? '', at: clock.at, of: clock.of || t.duration || 0, playing: s.status === 'playing' || s.status === 'loading', loading: awaitingPlay || s.status === 'loading' }).catch(() => {})
}

/** YouTube Music stopped the song because Raag left the screen. Say so once, when there is someone to read it. */
let stopped = false, told = false
function tellStopped() {
  if (isAppHidden() || !stopped) return
  stopped = false
  if (told) return
  told = true
  if (!useUI.getState().account.premium) useUI.getState().say('YouTube Music stops in the background without Premium. Free music and songs on this phone keep playing.')
}
document.addEventListener('visibilitychange', tellStopped)
onScreenReturn(tellStopped)

/** Says where the music comes from when that changes, and what to expect of it. */
let from = ''
function sayWhere() {
  const t = current(), { account, say } = useUI.getState()
  if (!t || (t.videoId && !t.localId && !account.ready)) return
  const kind = t.localId ? 'device' : t.free ? t.free.split(':')[0] : 'youtube'
  if (kind === from) return
  from = kind
  if (kind === 'youtube' && !account.premium) say(platform === 'android' ? 'Ads may show, and it stops when you leave Raag or turn the screen off. Premium has neither.' : 'Ads may show, unless your account has Premium.', { title: 'Playing from YouTube Music', free: true })
  else if (kind === 'radio') say('It is live, and keeps playing in the background. The station may have its own ads.', { title: `Playing from ${sourceOf(t).name}` })
  else if (t.free && kind !== 'device') say('Free, with no ads. It keeps playing in the background.', { title: `Playing from ${sourceOf(t).name}` })
}
// The first song can start before it is known whose account this is.
useUI.subscribe((s, b) => { if (s.account.ready && !b.account.ready && get().status === 'playing') sayWhere() })

function heard(state: string, ad: boolean) {
  const before = get().status
  // Audio focus is held by a phone call or alarm: stay paused without reloading or giving up until focus returns.
  if (state === 'waiting') {
    clearRetry(true)
    if (before !== 'paused' || get().slow) set({ status: 'paused', slow: false })
    announce()
    return
  }
  // A station that ends has lost its connection.
  if (state === 'ended' && isLive(current())) return void (++skips < 4 ? begin() : skipOver(`“${current()!.title}” stopped. Press play to try again.`, false))
  if (state === 'ended') { clearRetry(true); if (!ad) { if (others.leads()) void next(true); else others.ended() } return }
  const hidden = isAppHidden()
  if (state === 'paused' && hidden && (before === 'playing' || before === 'loading') && !ownPlayer(current())) stopped = true
  const status = state === 'playing' ? 'playing' : state === 'paused' ? 'paused' : state === 'loading' ? 'loading' : before
  if (status === 'loading' && awaitingPlay && !playerLoading) {
    playerLoading = true
    const t = current()
    if (t) armRetry(t, 20_000)
  }
  if (status === 'playing' || ad) { skips = 0; clearRetry(true); if (status === 'playing') sayWhere() }
  if (status === 'paused' && (before === 'playing' || (before === 'loading' && hidden)) && !ad) { clearRetry(true); others.stopped() }
  if (status !== before || ad !== get().ad) { set({ status, ad }); announce() }
  else if (status === 'playing') announce()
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
on('ytm.time', e => { const t = current(); if (t?.videoId === e.videoId && !t?.localId) { hear(e.at); tick(e.at, e.of) } })
on('ytm.error', e => { if (!cold && current()?.videoId === e.videoId) skipOver(`“${current()!.title}” cannot be played on YouTube Music`) })
on('ytm.crashed', () => {
  const t = current()
  if (!t || ownPlayer(t)) return
  clearRetry(true)
  cold = true
  set({ status: 'paused', ad: false, slow: false })
  announce()
})
on('device.state', e => { if (e.id && e.id === ownPlayer(current()) && !cold) heard(e.state, false) })
on('device.time', e => { const t = current(); if (e.id && e.id === ownPlayer(t)) { hear(e.at); tick(e.at, e.of || (isLive(t) ? 0 : t?.duration ?? 0)) } })      // A stream may not know its own length.
on('device.error', e => {
  const t = current()
  if (!t?.free || e.id !== t.free || cold) return
  if (get().status === 'paused') { clearRetry(true); cold = true; return }
  skipOver(`“${t.title}” does not play right now`, !isLive(t))
})
on('command', ({ name, at }) => {
  if (name === 'toggle') toggle()
  else if (name === 'play') play()
  else if (name === 'pause') pause()
  else if (name === 'next') void next()
  else if (name === 'previous') previous()
  else if (name === 'seek') seek(at)
})

/* Have the start of the next song ready, so moving on to it is quick. */
let prepareTimer = 0, prepared = ''
usePlayer.subscribe(s => {
  const next = s.status === 'playing' && !s.ad && !useSettings.getState().saver && !away() ? s.queue[s.index + 1] : undefined
  const id = next?.videoId ?? (next?.free && !isLive(next) && !isKept(next) ? next.free : '')
  const pair = `${s.queue[s.index]?.id}>${id}`
  if (!id || pair === prepared) return
  prepared = pair
  clearTimeout(prepareTimer)
  prepareTimer = window.setTimeout(() => void (next!.videoId ? ytm('prepare', { videoId: id }) : call('device.prepare', { id, url: freeUrl(id) })).catch(() => {}), 1500)
})

/* Remember the queue between launches. A queue can be long, so it is only written when it changes. Where you are in it is a note of its own. */
const LONG = 500
let saveTimer = 0, stored: { queue: Track[]; from: number; id: number } = { queue: [], from: 0, id: 0 }
interface Place { index: number; at: number; repeat: Player['repeat']; volume: number; autoplay: boolean; shuffle?: boolean }
usePlayer.subscribe((s, b) => {
  if (s.queue === b.queue && s.index === b.index && s.repeat === b.repeat && s.shuffle === b.shuffle && s.volume === b.volume && s.autoplay === b.autoplay && s.status === b.status) return
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    const { queue, index, repeat, volume, autoplay, shuffle } = get()
    const place = (): Place => ({ index: index - stored.from, at: clock.at, repeat, volume, autoplay, shuffle })
    if (queue !== stored.queue || index < stored.from || (index > stored.from + LONG - 100 && stored.from + LONG < queue.length)) {
      stored = { queue, from: Math.max(0, index - 50), id: Date.now() }
      const part = queue.slice(stored.from, stored.from + LONG)
      void save('player', { ...place(), id: stored.id, queue: part, places: shuffle ? placesOf(part) : undefined })
    }
    void save('place', { ...place(), of: stored.id })
  }, 800)
})

export async function restorePlayer() {
  const [p, last] = await Promise.all([load<Place & { queue: Track[]; id?: number; places?: number[] }>('player'), load<Place & { of: number }>('place')])
  if (!p || get().queue.length) return
  const { index, at, repeat, volume, autoplay, shuffle } = last && last.of === p.id && p.queue[last.index] ? last : p
  order = inOrder(p.queue, p.places)
  stored = { queue: p.queue, from: 0, id: p.id ?? 0 }
  cold = true
  set({ queue: p.queue, index, repeat, volume, autoplay, shuffle: !!shuffle, status: p.queue.length ? 'paused' : 'idle' })
  tick(at ?? 0, current()?.duration ?? 0)
  if (volume !== 1) setVolume(volume)
  makeReady()
}
