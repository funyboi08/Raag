import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Track } from '../src/lib/types'

/* How often the players report the time while Raag is hidden. */
const free: Track = { id: 'audius:trk01', free: 'audius:trk01', title: 'Free', artist: 'Artist', duration: 4000 }
async function harness() {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async () => undefined, save: async () => {} }))
  const bridge = await import('../src/lib/bridge'), emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const calls: { method: string; params: any }[] = []
  bridge.useWebStandIn((id, method, params) => { calls.push({ method, params }); queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: true, result: null }))) })
  const event = (name: string, data: any) => emit(JSON.stringify({ type: 'event', name, data })), player = await import('../src/store/player')
  const beats = () => calls.filter(c => c.method === 'device.beat').map(c => c.params.ms)
  /** The player, which reports as often as it was last asked to. */
  let at = 0
  const run = async (seconds: number) => { for (let left = seconds * 1000; left > 0;) { const ms = beats().at(-1) ?? 500; await vi.advanceTimersByTimeAsync(ms); left -= ms; at += ms / 1000; if (player.usePlayer.getState().status === 'playing') event('device.time', { id: free.free, at, of: 4000 }) } }
  player.playAll([free])
  await vi.advanceTimersByTimeAsync(20)
  event('device.state', { id: free.free, state: 'playing' })
  return { player, event, calls, beats, run }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {}, toggleAttribute() {} }, querySelector: () => null, getElementById: () => null, hidden: false })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('asks for less while hidden, and for more again on screen', async () => {
  const h = await harness()
  await h.run(5)
  expect(h.beats()).toEqual([])
  h.event('screen', false)
  await h.run(20)
  h.event('screen', true)
  expect(h.beats()).toEqual([5000, 500])
})

it('looks closely until a song that was started while hidden really plays', async () => {
  const h = await harness()
  h.event('screen', false)
  await h.run(10)
  h.player.pause()
  h.player.play()
  expect(h.beats()).toEqual([5000, 500])
  h.event('device.state', { id: free.free, state: 'playing' })
  await h.run(10)
  expect(h.beats()).toEqual([5000, 500, 5000])
  expect(h.calls.filter(c => c.method === 'device.load')).toHaveLength(1)      // It was not started a second time.
})

it('still counts the first seconds of listening while hidden', async () => {
  const h = await harness()
  h.event('screen', false)
  await h.run(5)
  expect(h.calls.some(c => c.method === 'song.keep')).toBe(false)
  await h.run(15)
  expect(h.calls.some(c => c.method === 'song.keep')).toBe(true)
})

it('fades out smoothly and stops on time while hidden', async () => {
  const h = await harness()
  h.player.sleepIn(1)
  h.event('screen', false)
  await h.run(50)
  expect(h.beats()).toEqual([5000, 500])
  await h.run(12)
  const levels = h.calls.filter(c => c.method === 'device.volume').map(c => c.params.value)
  expect(levels.length).toBeGreaterThan(12)
  expect(h.player.usePlayer.getState().status).toBe('paused')
})

it('stays exact while another device plays along', async () => {
  const h = await harness()
  h.player.others.close = () => true
  h.event('screen', false)
  await h.run(10)
  expect(h.beats()).toEqual([])
})

it('tells the lock screen where a song really stopped while hidden', async () => {
  const h = await harness(), told = () => h.calls.filter(c => c.method === 'nowPlaying').at(-1)!.params
  h.event('screen', false)
  await h.run(20)
  const last = h.player.clock.at
  await vi.advanceTimersByTimeAsync(4000)      // The next report is a second away.
  expect(h.player.position()).toBeCloseTo(last + 4, 1)
  h.player.pause()
  expect(told()).toMatchObject({ playing: false })
  expect(told().at).toBeCloseTo(last + 4, 1)
  h.event('device.time', { id: free.free, at: last + 3.2, of: 4000 })      // The player's own word goes before the estimate.
  h.event('device.state', { id: free.free, state: 'paused' })
  expect(told()).toMatchObject({ playing: false, at: last + 3.2 })
  await vi.advanceTimersByTimeAsync(4000)
  expect(h.player.position()).toBe(last + 3.2)
})

it('counts every second that was heard, also around a return to the screen', async () => {
  const { player, event, run } = await harness()
  event('screen', false)
  await run(10)
  const heard = player.listened, at = player.clock.at
  await vi.advanceTimersByTimeAsync(4000)
  event('screen', true)      // Four seconds after the last report.
  event('device.time', { id: free.free, at: at + 4.5, of: 4000 })
  expect(player.listened - heard).toBeCloseTo(4.5, 0)
})

it('shows where a held slider would go, and goes there only when it is let go', async () => {
  const { player, calls, run } = await harness(), seeks = () => calls.filter(c => c.method === 'device.seek').map(c => c.params.at)
  await run(10)
  let painted = 0
  const stop = player.onTick(() => { painted++ })
  player.hold(0.5)
  expect(painted).toBe(1)
  expect(player.timeShown()).toBe(2000)
  player.hold(0.75)
  await run(3)      // The song goes on underneath, and does not pull the time back.
  expect(player.timeShown()).toBe(3000)
  expect(player.clock.at).toBeLessThan(20)
  expect(seeks()).toEqual([])
  player.seek(0.75 * player.clock.of); player.hold()
  expect(seeks()).toEqual([3000])
  expect(player.timeShown()).toBe(3000)
  player.hold(0.1); player.hold()      // Taken away by the system.
  expect(player.timeShown()).toBe(player.clock.at)
  expect(seeks()).toEqual([3000])
  stop()
})
