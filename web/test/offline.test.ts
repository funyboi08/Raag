import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../src/lib/types'
import { shorter } from '../src/lib/pages'

const yt = (n: number): Track => ({ id: `yt:vid000${n}`, videoId: `vid000${n}`, title: `Song ${n}`, artist: 'Artist', duration: 240 })
const free = (n: number): Track => ({ id: `audius:trk0${n}`, free: `audius:trk0${n}`, title: `Free ${n}`, artist: 'Artist', duration: 200 })
const radio: Track = { id: 'radio:air', free: 'radio:air', title: 'All India Radio', artist: 'Live' }
const file = (n: number): Track => ({ id: `dev:${n}`, localId: `file${n}`, title: `Song ${n}`, artist: 'Artist', duration: 240 })

async function harness(away = false) {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async () => undefined, save: async () => {} }))
  const bridge = await import('../src/lib/bridge')
  const emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const calls: { method: string; params: any }[] = []
  let full = false
  bridge.useWebStandIn((id, method, params) => {
    calls.push({ method: method === 'ytm' ? 'ytm.' + params.method : method, params: method === 'ytm' ? params.params : params })
    const ok = !(method === 'song.keep' && full)
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok, result: null, error: ok ? undefined : 'full' })))
  })
  const event = (name: string, data: any) => emit(JSON.stringify({ type: 'event', name, data }))
  const player = await import('../src/store/player'), { useLibrary } = await import('../src/store/library'), { useAway } = await import('../src/lib/online'), { useUI } = await import('../src/store/ui'), offline = await import('../src/store/offline')
  useAway.setState({ away })
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  /** Plays on for so many seconds, with a report twice a second, as the shells do. */
  const listen = async (id: string, from: number, seconds: number) => { for (let t = 0.5; t <= seconds; t += 0.5) { await wait(500); event('device.time', { id, at: from + t, of: 200 }) } }
  const start = async (list: Track[], i = 0) => { player.playAll(list, i, undefined, false); await wait(20); const t = player.current(); if (t?.free) event('device.state', { id: t.free, state: 'playing' }); await wait(20) }
  return { player, calls, event, wait, listen, start, offline, useLibrary, useAway, now: () => player.current()?.id, kept: () => useLibrary.getState().kept.map(t => t.id), said: () => useUI.getState().toast?.text, asked: () => calls.filter(c => c.method === 'song.keep'), loads: () => calls.filter(c => c.method === 'device.load').map(c => c.params.id), fill: (v: boolean) => { full = v } }
}

beforeEach(() => {
  vi.useFakeTimers()
  const store = new Map<string, string>()
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null, hidden: false })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('saving free songs', () => {
  it('saves a song after half a minute of listening, once, and lists it when the file is complete', async () => {
    const h = await harness()
    await h.start([free(1)])
    await h.listen(free(1).free!, 0, 29)
    expect(h.asked()).toHaveLength(0)
    await h.listen(free(1).free!, 29, 10)
    expect(h.asked()).toHaveLength(1)
    expect(h.kept()).toEqual([])
    h.event('song.kept', { id: free(1).free })
    expect(h.kept()).toEqual([free(1).id])
  })

  it('does not count moving about in the song as listening', async () => {
    const h = await harness()
    await h.start([free(1)])
    await h.listen(free(1).free!, 0, 5)
    h.player.seek(150)
    await h.listen(free(1).free!, 150, 5)
    h.event('device.time', { id: free(1).free, at: 199, of: 200 })
    expect(h.asked()).toHaveLength(0)
  })

  it('never saves live radio or a song from YouTube Music', async () => {
    const h = await harness()
    await h.start([radio])
    await h.listen(radio.free!, 0, 60)
    await h.start([yt(1)])
    h.event('ytm.state', { state: 'playing', ad: false, videoId: yt(1).videoId })
    for (let t = 0; t < 60; t += 0.5) { await h.wait(500); (globalThis as any).window.__raagEmit(JSON.stringify({ type: 'engine', data: { type: 'time', videoId: yt(1).videoId, at: t, of: 240 } })) }
    expect(h.asked()).toHaveLength(0)
  })

  it('says once that the device is too full', async () => {
    const h = await harness()
    h.fill(true)
    await h.start([free(1), free(2)])
    await h.listen(free(1).free!, 0, 31)
    expect(h.said()).toContain('stopped saving songs')
    const { useUI } = await import('../src/store/ui')
    useUI.setState({ toast: null })
    await h.start([free(1), free(2)], 1)
    await h.listen(free(2).free!, 0, 31)
    expect(h.asked()).toHaveLength(2)
    expect(h.said() ?? '').not.toContain('stopped saving')
  })

  it('drops a saved song whose file does not play', async () => {
    const h = await harness()
    h.useLibrary.setState({ kept: [free(1), free(2)] })
    h.event('song.lost', { id: free(1).free })
    expect(h.kept()).toEqual([free(2).id])
  })
})

describe('without internet', () => {
  it('knows what plays: files, saved free songs, and songs that are also here as a file', async () => {
    const h = await harness(true)
    h.useLibrary.setState({ kept: [free(1)], device: [file(3)] })
    expect([file(3), free(1), yt(3), free(2), yt(4), radio].map(h.offline.playsOffline)).toEqual([true, true, true, false, false, false])
  })

  it('says that a song needs internet and leaves the music as it is', async () => {
    const h = await harness(true)
    h.useLibrary.setState({ kept: [free(1)] })
    await h.start([free(1)])
    h.player.playAll([yt(1), yt(2)], 1)
    expect(h.said()).toBe('“Song 2” needs internet')
    expect(h.now()).toBe(free(1).id)
  })

  it('next and previous go to the nearest song that plays', async () => {
    const h = await harness(true)
    h.useLibrary.setState({ kept: [free(1), free(2)] })
    await h.start([free(1), yt(1), radio, free(2), yt(2)])
    await h.player.next()
    expect(h.now()).toBe(free(2).id)
    h.player.previous(true)
    expect(h.now()).toBe(free(1).id)
  })

  it('goes on to a song that plays when one ends, and stops at the end of them', async () => {
    const h = await harness(true)
    h.useLibrary.setState({ kept: [free(1), free(2)] })
    await h.start([free(1), yt(1), free(2), yt(2)])
    h.event('device.state', { id: free(1).free, state: 'ended' })
    await h.wait(20)
    expect(h.now()).toBe(free(2).id)
    h.event('device.state', { id: free(2).free, state: 'ended' })
    await h.wait(20)
    expect(h.player.usePlayer.getState().status).toBe('paused')
  })

  it('goes on with other saved songs when the queue ends', async () => {
    const h = await harness(true)
    h.useLibrary.setState({ kept: [free(1), free(2)] })
    await h.start([free(1)])
    h.event('device.state', { id: free(1).free, state: 'ended' })
    await h.wait(20)
    expect(h.now()).toBe(free(2).id)
  })

  it('plays the copy of a YouTube song, also when Play saved copies is off', async () => {
    const h = await harness(true)
    const { change } = await import('../src/store/settings')
    change({ savedCopies: false })
    h.useLibrary.setState({ device: [file(3)] })
    await h.start([yt(3)])
    expect(h.loads()).toEqual(['file3'])
    expect(h.calls.some(c => c.method === 'ytm.load')).toBe(false)
  })

  it('starts a list at its first song that plays', async () => {
    const h = await harness(true)
    h.useLibrary.setState({ kept: [free(2)] })
    h.player.playAll([yt(1), free(2), yt(2)], -1, undefined, false)
    expect(h.now()).toBe(free(2).id)
  })
})

describe('a long list that was saved', () => {
  const list = (n: number, next?: string) => ({ tracks: Array.from({ length: n }, (_, i) => ({ id: 't' + i })), next })
  it('is not cut short by the first part of the same list', () => {
    expect(shorter(list(100, 'more'), list(300))).toBe(true)
    expect(shorter(list(100), list(300))).toBe(false)      // It really is shorter now.
    expect(shorter({ tracks: [{ id: 'new' }, ...list(99).tracks], next: 'more' }, list(300))).toBe(false)
    expect(shorter(list(100, 'more'), undefined)).toBe(false)
  })
})
