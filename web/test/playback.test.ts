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
  let deferLoad: (() => void) | null = null
  let holdLoad = false

  bridge.useWebStandIn((id, method, params) => {
    calls.push({ method: method === 'ytm' ? 'ytm.' + params.method : method, params: method === 'ytm' ? params.params : params })
    if (method === 'ytm') {
      if (params.method === 'load') {
        const reply = () => emit(JSON.stringify({ type: 'reply', id, ok: true, result: null }))
        if (holdLoad) { deferLoad = reply; return }
        if (ytmAutoStart) setTimeout(() => event('ytm.state', { state: 'playing', ad: false, videoId: params.params.videoId }), 50)
      }
      if (params.method === 'play' && ytmAutoStart) setTimeout(() => event('ytm.state', { state: 'playing', ad: false, videoId: params.params.videoId ?? [...calls].reverse().find(c => c.method === 'ytm.load')?.params.videoId }), 50)
    } else if (method === 'device.load') {
      const reply = () => emit(JSON.stringify({ type: 'reply', id, ok: true, result: null }))
      if (holdLoad) { deferLoad = reply; return }
      if (deviceAutoStart) setTimeout(() => event('device.state', { id: params.id, state: 'playing' }), 50)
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
    setHoldLoad(v: boolean) { holdLoad = v },
    finishHeldLoad() { const f = deferLoad; deferLoad = null; f?.() },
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
    await vi.advanceTimersByTimeAsync(21_000)
    expect(h.player.usePlayer.getState().status).toBe('paused')
    expect(h.calls.filter(c => c.method === 'ytm.load').length).toBe(loadsBefore + 1)
  })

  it('fix a: giving up pauses the real player and cancels any load still in progress', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('ytm.time', { videoId: 'vid0001', at: 50, of: 240 })
    h.player.pause()
    await vi.advanceTimersByTimeAsync(50)

    // Real player ignores play, and the retry reload hangs in flight past the 20 s give-up
    h.setYtmAutoStart(false)
    h.setHoldLoad(true)
    const pausesBefore = h.calls.filter(c => c.method === 'ytm.pause').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(4600)
    expect(h.calls.filter(c => c.method === 'ytm.load').length).toBe(2)

    // Give-up fires while begin()'s ytm.load is still awaiting reply
    await vi.advanceTimersByTimeAsync(20_100)
    expect(h.player.usePlayer.getState().status).toBe('paused')
    const pausesAtGiveUp = h.calls.filter(c => c.method === 'ytm.pause').length
    expect(pausesAtGiveUp).toBe(pausesBefore + 1)

    // When the stalled load finally resolves afterwards, begin() aborts and pauses again instead of playing
    h.finishHeldLoad()
    await vi.advanceTimersByTimeAsync(100)
    expect(h.player.usePlayer.getState().status).toBe('paused')
    expect(h.calls.filter(c => c.method === 'ytm.pause').length).toBe(pausesAtGiveUp + 1)
    const lastNowPlaying = [...h.calls].reverse().find(c => c.method === 'nowPlaying')?.params
    expect(lastNowPlaying?.playing).toBe(false)
  })

  it('fix b (loading): does not reload after 4.5 s if the real player answered loading, waiting at least 20 s', async () => {
    const h = await harness()
    h.player.playAll([freeSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('device.time', { id: 'audius:trk01', at: 20, of: 200 })
    h.player.pause()
    await vi.advanceTimersByTimeAsync(50)

    h.setDeviceAutoStart(false)
    const loadsBefore = h.calls.filter(c => c.method === 'device.load').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(300)
    // Real player responds that it is buffering/loading
    h.event('device.state', { id: 'audius:trk01', state: 'loading' })
    expect(h.player.usePlayer.getState().status).toBe('loading')

    // Must NOT reload at 4.5 s, 10 s, or 19 s
    await vi.advanceTimersByTimeAsync(19_000)
    expect(h.calls.filter(c => c.method === 'device.load').length).toBe(loadsBefore)
    expect(h.player.usePlayer.getState().status).toBe('loading')

    // Starts playing at 19.3 s without ever reloading
    h.event('device.state', { id: 'audius:trk01', state: 'playing' })
    await vi.advanceTimersByTimeAsync(100)
    expect(h.calls.filter(c => c.method === 'device.load').length).toBe(loadsBefore)
    expect(h.player.usePlayer.getState().status).toBe('playing')
  })

  it('fix b (phone call / delayed focus): never reloads or gives up while waiting, then plays with right status and buttons when call ends', async () => {
    const h = await harness()
    h.player.playAll([freeSong(1)])
    await vi.advanceTimersByTimeAsync(100)
    h.event('device.time', { id: 'audius:trk01', at: 40, of: 200 })
    h.player.pause()
    await vi.advanceTimersByTimeAsync(50)

    // Press play while a phone call holds audio focus (AUDIOFOCUS_REQUEST_DELAYED -> device.state 'waiting')
    h.setDeviceAutoStart(false)
    const loadsBefore = h.calls.filter(c => c.method === 'device.load').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(50)
    h.event('device.state', { id: 'audius:trk01', state: 'waiting' })

    // While on the call: paused status/buttons, wake lock released, zero reloads even after 2 minutes
    expect(h.player.usePlayer.getState().status).toBe('paused')
    const duringCall = [...h.calls].reverse().find(c => c.method === 'nowPlaying')?.params
    expect(duringCall).toMatchObject({ playing: false, loading: false })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(h.calls.filter(c => c.method === 'device.load').length).toBe(loadsBefore)
    expect(h.player.usePlayer.getState().status).toBe('paused')

    // Call ends -> AUDIOFOCUS_GAIN -> DeviceMusic starts playing and emits device.state 'playing'
    h.event('device.state', { id: 'audius:trk01', state: 'playing' })
    await vi.advanceTimersByTimeAsync(50)
    expect(h.player.usePlayer.getState().status).toBe('playing')
    expect(h.calls.filter(c => c.method === 'device.load').length).toBe(loadsBefore)
    const afterCall = [...h.calls].reverse().find(c => c.method === 'nowPlaying')?.params
    expect(afterCall).toMatchObject({ playing: true, loading: false })
  })

  it('fix c: pressing play while an ad is already playing must not reload the song', async () => {
    const h = await harness()
    h.player.playAll([ytSong(1)])
    await vi.advanceTimersByTimeAsync(100)

    // An ad is playing on YouTube Music (no ytm.time ticks arrive during ads)
    h.setYtmAutoStart(false)
    h.event('ytm.state', { state: 'playing', ad: true, videoId: 'vid0001' })
    expect(h.player.usePlayer.getState()).toMatchObject({ status: 'playing', ad: true })

    const loadsBefore = h.calls.filter(c => c.method === 'ytm.load').length
    h.event('command', { name: 'play', at: 0 })
    await vi.advanceTimersByTimeAsync(30_000)

    // Song must never be reloaded while the ad is playing
    expect(h.calls.filter(c => c.method === 'ytm.load').length).toBe(loadsBefore)
    expect(h.player.usePlayer.getState()).toMatchObject({ status: 'playing', ad: true })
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
