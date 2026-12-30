import { create } from 'zustand'
import { call, on, platform, ytm } from '../lib/bridge'
import { load, save } from '../lib/db'
import { isLive } from '../lib/free'
import { newer, nowAt, packed, reasons, unpacked, type Shared } from '../lib/together'
import type { Track } from '../lib/types'
import { adopt, autoOf, clock, current, isAppHidden, next, onScreenReturn, others, ownPlayer, placesOf, position, setBeat, songKey, toggle, usePlayer } from './player'
import { useSettings } from './settings'
import { useUI } from './ui'

/* ---- Speakers and headphones ---- */

export interface Output { id: string; name: string; kind: 'builtin' | 'bluetooth' | 'wired' | 'usb' | 'screen' | 'airplay' | 'other'; on: boolean; joins: boolean; level: number | null; /** The name its owner gave it, when that is another one. */ nick?: string }
interface Outputs {
  list: Output[]
  /** Several can play at once here. A Mac always can. A phone only when Android offers it for what is connected. */
  many: boolean
  /** Android wants to be asked before it names every Bluetooth device. */
  ask: boolean
  /** The phone has a sound panel of its own. */
  panel: boolean
}
export const useOutputs = create<Outputs>(() => ({ list: [], many: false, ask: false, panel: false }))
const hear = (o: Partial<Outputs> | null) => { if (o?.list) useOutputs.setState(o) }
on('outputs', hear)
on('say', (text: string) => useUI.getState().say(text))
export const lookAtOutputs = () => call('outputs').then(hear, () => {})
const say = (e: Error) => useUI.getState().say(e.message)

export function playOn(o: Output, yes: boolean) {
  const { list } = useOutputs.getState()
  if (platform === 'android') {
    const move = (id: string) => call('outputs.play', { id, on: yes }).then(hear)
    if (!useOutputs.getState().ask) return void move(o.id).catch(say)
    // Android moves music between devices only for apps that may see them. Ask, and then do what was pressed.
    return void call<Outputs>('outputs.allow', {}, 120).then(now => {
      hear(now)
      // It knows them by other ids from here on.
      const same = now.list.find(x => x.name === o.name) ?? now.list.find(x => x.kind === o.kind)
      return same && move(same.id)
    }).catch(say)
  }
  const ids = list.filter(x => (x.id === o.id ? yes : x.on)).map(x => x.id)
  if (!ids.length) return useUI.getState().say('Turn on another device to move the music there')
  // An output that already combines others can only play by itself.
  void call('outputs.play', { ids: o.joins && list.every(x => x.joins || !x.on) ? ids : [o.id] }).then(hear, say)
}
let levelTimer = 0
export function setLevel(id: string, value: number) {
  useOutputs.setState(s => ({ list: s.list.map(o => (o.id === id ? { ...o, level: value } : o)) }))
  clearTimeout(levelTimer)
  levelTimer = window.setTimeout(() => void call('outputs.level', { id, value }).catch(() => {}), 40)
}
export const askForOutputs = () => call('outputs.allow', {}, 120).then(hear, say)

/* ---- Your other devices ---- */

export interface Device {
  id: string; name: string; kind: string
  near: boolean
  /** Signed in to the same account. */
  same: boolean
  /** Allowed before. */
  known: boolean
  on: boolean
  asking: '' | 'you' | 'them'
  code: string
  /** How far its clock is ahead of this one, in milliseconds. */
  offset: number
}
/** What a device played last. `when` is by this device's clock. */
export interface Last { queue: Track[]; index: number; at: number; when: number; playing: boolean }
interface Links {
  running: boolean
  /** macOS has not been allowed to look at the local network. */
  blocked: boolean
  me: string
  list: Device[]
  last: Record<string, Last>
  /** The devices this one plays together with. */
  together: string[]
  /** Why the song stopped here while the others go on. Empty when it did not. */
  held: string
}
export const useLink = create<Links>(() => ({ running: false, blocked: false, me: '', list: [], last: {}, together: [], held: '' }))
const get = useLink.getState, set = useLink.setState
const device = (id: string) => get().list.find(d => d.id === id)
const post = (id: string, data: object) => void call('link.send', { id, data }).catch(() => {})
const partners = () => get().together.filter(id => device(id)?.on)

/** Runs while the switch is on and someone is signed in. */
let running = ''
function keepRunning() {
  const { signedIn, id, ready } = useUI.getState().account, want = useSettings.getState().link && signedIn ? id : ''
  if (!ready || want === running) return
  running = want
  void (want ? call('link.start', { account: want }) : call('link.stop')).catch(() => {})
}
useUI.subscribe((s, was) => { if (s.account !== was.account) keepRunning() })
useSettings.subscribe((s, was) => { if (s.link !== was.link) keepRunning(); if (s.late !== was.late) nudge(); if (s.pickUp && !was.pickUp) pickUp() })

on('link.devices', (d: Pick<Links, 'running' | 'blocked' | 'me' | 'list'>) => {
  const before = get().list
  set({ running: d.running, blocked: d.blocked, me: d.me, list: d.list })
  for (const x of d.list) {
    const was = before.find(b => b.id === x.id)
    if (x.on && !was?.on) { post(x.id, { k: 'last', ...mine() }); if (get().together.includes(x.id)) post(x.id, { k: 'state', s: full() }) }
    if (x.asking === 'you' && was?.asking !== 'you') useUI.setState({ sheet: { name: 'devices' } })
    if (was?.on && !x.on) lost(x.id)
  }
  if (!d.running) set({ together: [], held: '' })
})

const WHY: Record<string, (name: string) => string> = {
  declined: n => `${n} did not allow it`,
  account: n => `${n} is signed in to another YouTube Music account`,
  late: n => `Nobody answered on ${n}. Try again`,
  stranger: n => `${n} does not know this device any more. Connect again`,
  forget: n => `${n} removed this device`,
}
on('link.closed', ({ name, why }: { name: string; why: string }) => { const text = WHY[why]?.(name); if (text) useUI.getState().say(text) })

export const connect = (id: string) => void call('link.connect', { id }).catch(say)
export const cancelConnect = (id: string) => void call('link.cancel', { id }).catch(say)
export const answer = (id: string, yes: boolean) => void call('link.answer', { id, yes }).catch(say)
export function forget(id: string) {
  leave(id)
  void call('link.forget', { id }).catch(say)
  set(s => { const { [id]: _, ...last } = s.last; return { last } })
  void save('devices', get().last)
}

/* ---- What was played last ---- */

/** When someone last did something with the music here. Restored music keeps the time it was left. */
let touched = 0
const sounding = () => { const { status } = usePlayer.getState(); return status === 'playing' || status === 'loading' }
const mine = () => { const s = usePlayer.getState(), playing = sounding(); return { ...packed(s.queue, s.index), at: position(), when: playing ? Date.now() : touched, playing } }

function tellLast() {
  touched = Date.now()
  localStorage.setItem('raag.touched', String(touched))
  if (!current()) return
  for (const d of get().list) if (d.on && !get().together.includes(d.id)) post(d.id, { k: 'last', ...mine() })
}

export async function restoreLink() {
  touched = Number(localStorage.getItem('raag.touched')) || 0
  const last = await load<Record<string, Last>>('devices')
  if (last) set(s => ({ last: { ...last, ...s.last } }))
  void lookAtOutputs()
  keepRunning()
}

/** Has the newest song from another device ready here, unless something plays or this device was used later. */
function pickUp() {
  if (!useSettings.getState().pickUp || get().together.length || sounding()) return
  const best = Object.values(get().last).filter(l => l.queue.length).sort((a, b) => b.when - a.when)[0]
  if (!best || best.when <= touched + 1000) return
  touched = best.when
  localStorage.setItem('raag.touched', String(touched))
  quietly(() => adopt(best.queue, best.index, nowAt({ ...best, loading: false }, 0), false))
}

/** Moves the music here: this device plays on from where the other one is, and that one stops. */
export function continueHere(id: string) {
  const l = get().last[id]
  if (!l) return
  if (l.playing) post(id, { k: 'pause' })
  adopt(l.queue, l.index, nowAt({ ...l, loading: false }, 0), true)
}

/* ---- Playing together ---- */

let shared: Shared = { rev: 0, by: '', index: -1, playing: false, loading: false, at: 0, when: 0, repeat: 'off', shuffle: false, queue: [] }
/** Changes that come from another device must not be sent back as if someone had made them here. */
let quiet = false
const quietly = (fn: () => void) => { quiet = true; try { fn() } finally { quiet = false } }
const line = (q: Track[]) => q.map(songKey).join('\n')
let sentLine = ''
let beatAt = 0

const leading = () => !partners().length || !shared.by || shared.by === get().me
const late = () => useSettings.getState().late / 1000

function snapshot(): Shared {
  const s = usePlayer.getState(), p = packed(s.queue, s.index), part = s.queue.slice(s.index - p.index, s.index - p.index + p.queue.length)
  return { rev: shared.rev, by: shared.by, index: p.index, queue: p.queue, playing: sounding(), loading: s.status === 'loading', at: clock.at, when: Date.now(), repeat: s.repeat, shuffle: s.shuffle, ...(s.shuffle && { places: placesOf(part) }), auto: autoOf(part) }
}
/** Everything, for a device that has just joined. The others are told only what changed. */
const full = (): Shared => (shared.by === get().me || !shared.by ? { ...snapshot(), rev: shared.rev, by: get().me } : { ...shared })

let queued = false
function acted() {
  if (quiet || queued) return
  queued = true
  // One press can change several things. Tell the others once, after the last of them.
  queueMicrotask(() => {
    queued = false
    tellLast()
    if (!get().together.length) return
    shared = { ...snapshot(), rev: shared.rev + 1, by: get().me }
    beatAt = 0
    set({ held: '' })
    void ytm('follow', {}).catch(() => {})
    const now = line(shared.queue!), same = now === sentLine
    sentLine = now
    for (const id of partners()) post(id, { k: 'state', s: same ? { ...shared, queue: undefined } : shared })
  })
}
others.acted = acted
others.leads = leading
others.close = () => partners().length > 0
useLink.subscribe((s, was) => { if (s.together !== was.together || s.list !== was.list) setBeat() })
/** Songs added, removed or shuffled. A song that this device has only looked up is not a change. */
usePlayer.subscribe((s, was) => {
  if (quiet || !get().together.length || (s.queue === was.queue && s.repeat === was.repeat && s.shuffle === was.shuffle)) return
  if (s.repeat !== was.repeat || s.shuffle !== was.shuffle || line(packed(s.queue, s.index).queue) !== line(shared.queue ?? [])) acted()
})
others.stopped = () => {
  if (!partners().length) return
  const { signedIn, premium } = useUI.getState().account, away = platform === 'android' && isAppHidden() && !(signedIn && premium)
  // Never start it again by itself while it may be YouTube that stopped it: how many devices may play is its decision.
  set({ held: away ? AWAY : HELD })
  useUI.getState().say(away ? AWAY : HELD)
}
const HELD = 'The song stopped here and plays on there. Press play to join in again. YouTube allows one device at a time per account, unless you have a Family or Two-person plan.'
const AWAY = 'YouTube Music stops when the screen is off, unless you have Premium. It joins in again when you open Raag.'
others.rejoin = () => {
  if (!get().held || !partners().length || !shared.playing || !shared.queue?.length) return false
  set({ held: '' })
  quietly(() => adopt(shared.queue!, shared.index, nowAt(shared, 0) + late(), true, shared.places, reasons(shared.auto)))
  if (!leading()) level(shared.at, shared.when)
  return true
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!isAppHidden() && get().held === AWAY) others.rejoin() })
onScreenReturn(() => { if (get().held === AWAY) others.rejoin() })
/** The song is over here, and the leading device starts the next one. If it does not, carry on alone. */
let waiting = 0
others.ended = () => { const rev = shared.rev; clearTimeout(waiting); waiting = window.setTimeout(() => { if (shared.rev === rev) void next(true) }, 5000) }

/** Do as the device that acted last does. */
function apply(s: Shared, from: Device) {
  const queue = s.queue ? unpacked(s.queue) : shared.queue ?? []
  if (!queue.length || !queue[s.index]) return
  shared = { ...s, queue, places: s.places ?? (s.queue ? undefined : shared.places), when: s.when - from.offset }
  sentLine = line(queue)
  clearTimeout(waiting)
  set({ held: '' })
  touched = Date.now()
  quietly(() => {
    usePlayer.setState({ repeat: s.repeat === 'all' || s.repeat === 'one' ? s.repeat : 'off', shuffle: !!s.shuffle })
    adopt(queue, s.index, nowAt(shared, 0) + (s.playing ? late() : 0), !!s.playing, shared.places, reasons(shared.auto))
  })
  if (s.playing && !s.loading) level(shared.at, shared.when)
  for (const id of partners()) if (id !== from.id) post(id, { k: 'state', s: shared })
}

/** Keeps the player here level with where the song is on the leading device. */
let base: { at: number; when: number } | null = null
function level(at: number, when: number) {
  base = { at, when }
  const t = current()
  if (t?.videoId && !t.localId) void ytm('follow', { videoId: t.videoId, at: at + late(), when }).catch(() => {})
}
/** The timing was changed by hand. */
function nudge() {
  if (!partners().length) return
  if (leading()) beatAt = 0; else if (base) level(base.at, base.when)
}

on('ytm.time', (e: { videoId: string; at: number; now?: number }) => { const t = current(); if (t?.videoId === e.videoId && !t.localId) beat(e.at, e.now ?? Date.now()) })
let slid = 0
on('device.time', (e: { id: string; at: number }) => {
  if (!get().together.length || ownPlayer(current()) !== e.id || isLive(current())) return
  if (leading()) return beat(e.at, Date.now())
  if (!base || Date.now() - slid < 3000) return
  // The system's players only jump. A small gap is better left alone than heard as a skip.
  const to = base.at + late() + (Date.now() - base.when) / 1000
  if (Math.abs(to - e.at) > 0.18) { slid = Date.now(); void call('device.seek', { at: to + 0.05 }).catch(() => {}) }
})
/** The leading device says every few seconds where it is. */
function beat(at: number, now: number) {
  const { ad, status } = usePlayer.getState()
  if (!get().together.length || !leading() || ad || status !== 'playing' || now - beatAt < 3000) return
  beatAt = now
  shared = { ...shared, at: at - late(), when: now, loading: false }
  for (const id of partners()) post(id, { k: 'beat', rev: shared.rev, at: shared.at, when: now })
}

function join(id: string) { if (!get().together.includes(id)) set(s => ({ together: [...s.together, id] })) }
export function playTogether(id: string) {
  join(id)
  shared = { ...snapshot(), rev: shared.rev + 1, by: get().me }
  sentLine = line(shared.queue!)
  beatAt = 0
  post(id, { k: 'join', s: shared })
}
/** Both go on by themselves from here. */
export function leave(id: string, tell = true) {
  if (!get().together.includes(id)) return
  set(s => ({ together: s.together.filter(x => x !== id), held: '' }))
  if (tell) post(id, { k: 'leave' })
  if (!get().together.length) { base = null; shared = { ...shared, by: '' }; void ytm('follow', {}).catch(() => {}) }
}

/** Wi-Fi comes and goes. Pick it up again if it is back soon, or else stop expecting it. */
const gone = new Map<string, number>()
function lost(id: string) {
  if (!get().together.includes(id)) return
  void ytm('follow', {}).catch(() => {})
  clearTimeout(gone.get(id))
  gone.set(id, window.setTimeout(() => { if (!device(id)?.on) { leave(id, false); useUI.getState().say(`Lost ${device(id)?.name ?? 'the other device'}. This one plays on`) } }, 45_000))
}

on('link.message', ({ id, offset, data }: { id: string; offset: number; data: any }) => {
  const d = device(id)
  if (!d || !data) return
  const from = { ...d, offset }
  if (data.k === 'last') {
    const queue = unpacked(data.queue), index = Number(data.index) || 0
    if (!queue[index]) return
    set(s => ({ last: { ...s.last, [id]: { queue, index, at: Number(data.at) || 0, when: (Number(data.when) || 0) - offset, playing: !!data.playing } } }))
    void save('devices', get().last)
    pickUp()
  } else if (data.k === 'pause') {
    if (sounding()) toggle()
  } else if (data.k === 'join' && data.s) {
    join(id)
    useUI.getState().say(`Playing together with ${d.name}`)
    // Music that is already on leads. Otherwise it is what the device that asked has.
    if ((sounding() && !data.s.playing) || !data.s.queue?.length) {
      shared = { ...snapshot(), rev: Math.max(shared.rev, data.s.rev) + 1, by: get().me }
      sentLine = line(shared.queue!)
      beatAt = 0
      post(id, { k: 'state', s: shared })
    } else apply(data.s, from)
  } else if (data.k === 'leave') { leave(id, false); useUI.getState().say(`${d.name} plays on its own now`) }
  else if (!get().together.includes(id)) { if (data.k === 'state') post(id, { k: 'leave' }) }
  else if (data.k === 'state' && data.s) { if (newer(data.s, shared)) apply(data.s, from) }
  else if (data.k === 'beat' && data.rev === shared.rev && !leading()) {
    shared = { ...shared, at: data.at, when: data.when - offset, loading: false }
    level(shared.at, shared.when)
    for (const other of partners()) if (other !== id) post(other, { k: 'beat', rev: shared.rev, at: shared.at, when: shared.when })
  }
})
