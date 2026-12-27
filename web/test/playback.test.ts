import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../src/lib/types'

const ytSong = (n: number): Track => ({ id: `yt:vid000${n}`, videoId: `vid000${n}`, title: `Song ${n}`, artist: 'Artist', duration: 240 })
const freeSong = (n: number): Track => ({ id: `audius:trk0${n}`, free: `audius:trk0${n}`, title: `Free ${n}`, artist: 'Artist', duration: 200 })

async function harness() {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async () => undefined, save: async () => {} }))
  const bridge = await import('../src/lib/bridge')
  const emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const event = (name: string, data: any) => emit(JSON.stringify({ type: 'event', name, data }))
  const calls: { method: string; params: any }[] = []
  let ytmAutoStart = true
  let deviceAutoStart = true

  bridge.useWebStandIn((id, method, params) => {
    calls.push({ method: method === 'ytm' ? 'ytm.' + params.method : method, params: method === 'ytm' ? params.params : params })
    if (method === 'ytm') {
      if (params.method === 'load' && ytmAutoStart) setTimeout(() => event('ytm.state', { state: 'playing', ad: false, videoId: params.params.videoId }), 50)
      if (params.method === 'play' && ytmAutoStart) setTimeout(() => event('ytm.state', { state: 'playing', ad: false, videoId: params.params.videoId ?? [...calls].reverse().find(c => c.method === 'ytm.load')?.params.videoId }), 50)
    } else if (method === 'device.load' && deviceAutoStart) {
      setTimeout(() => event('device.state', { id: params.id, state: 'playing' }), 50)
    } else if (method === 'device.play' && deviceAutoStart) {
      const lastId = [...calls].reverse().find(c => c.method === 'device.load')?.params.id
      setTimeout(() => event('device.state', { id: lastId, state: 'playing' }), 50)
    }
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: true, result: null })))
  })

  const player = await import('../src/store/player')
  return {
    player,
    calls,
    event,
    setYtmAutoStart(v: boolean) { ytmAutoStart = v },
    setDeviceAutoStart(v: boolean) { deviceAutoStart = v },
  }
}

describe('Feature 1: reliable earphone play/pause and recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    const store = new Map<string, string>()
    vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
    vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, hidden: false })
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('explicit play always commands the real player even when status is playing or loading', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    expect(h.player.usePlayer.getState().status).toBe('playing')

    const before = h.calls.filter(c => c.method === 'ytm.play').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(10)
    expect(h.calls.filter(c => c.method === 'ytm.play').length).toBe(before + 1)

    // Also when status is loading
    h.player.usePlayer.setState({ status: 'loading' })
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(10)
    expect(h.calls.filter(c => c.method === 'ytm.play').length).toBe(before + 2)
  })

  it('explicit pause always pauses the real player even when status is already paused', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.player.pause()
    await vi.advanceTimersByTimeAsync(50)
    expect(h.player.usePlayer.getState().status).toBe('paused')

    const before = h.calls.filter(c => c.method === 'ytm.pause').length
    h.event('command', { name: 'pause', at: 0 })
    await vi.advanceTimersByTimeAsync(10)
    expect(h.calls.filter(c => c.method === 'ytm.pause').length).toBe(before + 1)
  })

  it('toggle still flips between playing and paused', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('command', { name: 'toggle', at: 0 })
    expect(h.player.usePlayer.getState().status).toBe('paused')
    h.event('command', { name: 'toggle', at: 0 })
    expect(h.player.usePlayer.getState().status).toBe('playing')
  })

  it('reloads the same song at the same second once if play does not start, then gives up cleanly', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('ytm.time', { videoId: 'vid0001', at: 42.5, of: 240 })
    h.player.pause()
    await vi.advanceTimersByTimeAsync(50)

    // Simulate unresponsive real player after a long pause
    h.setYtmAutoStart(false)
    const loadsBefore = h.calls.filter(c => c.method === 'ytm.load').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(4600)

    // Must have retried once by reloading vid0001 at ~42.5s
    const loadsAfter = h.calls.filter(c => c.method === 'ytm.load')
    expect(loadsAfter.length).toBe(loadsBefore + 1)
    expect(loadsAfter.at(-1)?.params).toMatchObject({ videoId: 'vid0001', at: 42.5 })

    // If reload still does not start, it gives up paused instead of looping forever
    await vi.advanceTimersByTimeAsync(15_000)
    expect(h.player.usePlayer.getState().status).toBe('paused')
    expect(h.calls.filter(c => c.method === 'ytm.load').length).toBe(loadsBefore + 1)
  })

  it('does not skip to the next song when a free stream errors while paused, and reloads same song on play', async () => {
    const h = await harness()
    h.player.playAll([freeSong(1), freeSong(2)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('device.time', { id: 'audius:trk01', at: 33, of: 200 })
    h.player.pause()
    await vi.advanceTimersByTimeAsync(50)

    // Connection drops while paused
    h.event('device.error', { id: 'audius:trk01' })
    await vi.advanceTimersByTimeAsync(100)
    expect(h.player.current()?.id).toBe('audius:trk01')
    expect(h.player.usePlayer.getState().status).toBe('paused')

    // Next play reloads the exact same song at 33s
    const loadsBefore = h.calls.filter(c => c.method === 'device.load').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(100)
    const loads = h.calls.filter(c => c.method === 'device.load')
    expect(loads.length).toBe(loadsBefore + 1)
    expect(loads.at(-1)?.params).toMatchObject({ id: 'audius:trk01', at: 33 })
    expect(h.player.usePlayer.getState().status).toBe('playing')
  })

  it('handles ytm.crashed by pausing at current position and reloading on next play', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('ytm.time', { videoId: 'vid0001', at: 75, of: 240 })

    h.event('ytm.crashed', true)
    expect(h.player.usePlayer.getState().status).toBe('paused')
    expect(h.player.clock.at).toBe(75)

    const loadsBefore = h.calls.filter(c => c.method === 'ytm.load').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(100)
    const loads = h.calls.filter(c => c.method === 'ytm.load')
    expect(loads.length).toBe(loadsBefore + 1)
    expect(loads.at(-1)?.params).toMatchObject({ videoId: 'vid0001', at: 75 })
  })
})
