import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { leadArtist, mix } from '../src/lib/shuffle'
import type { Track } from '../src/lib/types'

const song = (n: number, artist = 'Artist ' + n): Track => ({ id: `yt:vid0${n}`, videoId: `vid0${n}`, title: `Song ${n}`, artist, duration: 200 })
const list = (n: number, artist?: (i: number) => string) => Array.from({ length: n }, (_, i) => song(i, artist?.(i)))
const ids = (q: Track[]) => q.map(t => t.id)
const pairs = (q: Track[]) => q.filter((t, i) => i && leadArtist(t) === leadArtist(q[i - 1])).length

async function harness(saved: Record<string, any> = {}, matches: Record<string, Track> = {}) {
  vi.resetModules()
  const disk: Record<string, any> = { ...saved }, writes: string[] = []
  vi.doMock('../src/lib/db', () => ({ load: async (k: string) => structuredClone(disk[k]), save: async (k: string, v: any) => { writes.push(k); disk[k] = structuredClone(v) } }))
  vi.doMock('../src/store/matcher', () => ({ resolve: async (t: Track) => (t.videoId ? t : matches[t.id] ?? { ...t, missing: true }) }))
  const bridge = await import('../src/lib/bridge'), emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const loads: string[] = []
  bridge.useWebStandIn((id, method, params) => { if (method === 'ytm' && params.method === 'load' && params.params.play !== false) loads.push(params.params.videoId); queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: true, result: method === 'ytm' && params.method === 'radio' ? [] : null }))) })
  const player = await import('../src/store/player'), s = () => player.usePlayer.getState()
  const wait = (ms = 20) => vi.advanceTimersByTimeAsync(ms)
  return { player, s, wait, loads, disk, writes, now: () => player.current()?.id, queue: () => ids(s().queue) }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null, hidden: false })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('mixing a list', () => {
  it('keeps every song, once', () => {
    const q = list(200, i => 'A' + (i % 9))
    expect(ids(mix(q)).sort()).toEqual(ids(q).sort())
    expect(mix([])).toEqual([])
  })
  it('never puts one artist twice in a row when the list allows it', () => {
    for (let k = 0; k < 200; k++) {
      expect(pairs(mix(list(9, i => (i < 5 ? 'Arijit Singh, X' + i : 'B' + i))))).toBe(0)      // Five of nine is the most that fits.
      expect(pairs(mix(list(40, i => 'A' + (i % 4))))).toBe(0)
    }
    expect(mix(list(5, () => 'One'))).toHaveLength(5)
  })
  it('does not begin with the song that just ended', () => {
    for (let k = 0; k < 100; k++) { const q = list(3, () => 'One'); expect(mix(q, q[1])[0]).not.toBe(q[1]) }
  })
  it('gives every song the same chance to come first', () => {
    const q = list(5), first = new Map<string, number>()
    for (let k = 0; k < 5000; k++) { const t = mix(q)[0].id; first.set(t, (first.get(t) ?? 0) + 1) }
    for (const n of first.values()) expect(Math.abs(n - 1000)).toBeLessThan(200)
  })
  it('is quick with thousands of songs', () => {
    const q = list(5000, i => 'A' + (i % 700)), t = performance.now()
    mix(q)
    expect(performance.now() - t).toBeLessThan(500)
  })
})

describe('the shuffle switch', () => {
  it('stays as it is when a list or a song starts', async () => {
    const h = await harness()
    h.player.toggleShuffle()
    h.player.playAll(list(30), -1)
    expect(h.s().shuffle).toBe(true)
    await h.player.playSong(song(99))
    expect(h.s().shuffle).toBe(true)
    h.player.toggleShuffle()
    h.player.playAll(list(30), -1)
    expect([h.s().shuffle, h.now()]).toEqual([false, song(0).id])
  })

  it('turned on: the song goes on, and only the songs after it are mixed', async () => {
    const h = await harness(), q = list(60)
    h.player.playAll(q, 20)
    await h.wait()
    const loads = h.loads.length
    h.player.toggleShuffle()
    await h.wait()
    expect(h.loads).toHaveLength(loads)      // Nothing was loaded again, so there is no gap.
    expect(h.now()).toBe(q[20].id)
    expect(h.queue().slice(0, 21)).toEqual(ids(q.slice(0, 21)))
    expect(h.queue().slice(21)).not.toEqual(ids(q.slice(21)))
    expect(h.queue().slice(21).sort()).toEqual(ids(q.slice(21)).sort())
  })

  it('turned off: the song goes on, and the rest follows in the order of the list', async () => {
    const h = await harness(), q = list(40)
    h.player.toggleShuffle()
    h.player.playAll(q, 7)
    await h.player.next()
    await h.player.next()
    const now = h.now()!, at = q.findIndex(t => t.id === now)
    h.player.toggleShuffle()
    expect(h.now()).toBe(now)
    expect(h.queue()).toEqual(ids(q))
    expect(h.s().index).toBe(at)
  })

  it('on: Play begins anywhere, and a song that was pressed comes first', async () => {
    const h = await harness(), q = list(50), first = new Set<string>()
    h.player.toggleShuffle()
    for (let k = 0; k < 40; k++) { h.player.playAll(q, -1); first.add(h.now()!) }
    expect(first.size).toBeGreaterThan(5)
    h.player.playAll(q, 12)
    expect([h.now(), h.s().index]).toEqual([q[12].id, 0])
    expect(h.queue()).toHaveLength(50)
  })

  it('mixes again for each round of Repeat all', async () => {
    const h = await harness(), q = list(20)
    h.player.toggleShuffle()
    h.player.cycleRepeat()
    h.player.playAll(q, -1)
    const round = h.queue()
    for (let i = 0; i < 20; i++) { if (i === 19) expect(h.now()).toBe(round[19]); await h.player.next(true) }
    expect(h.queue()).not.toEqual(round)
    expect(h.queue().sort()).toEqual([...round].sort())
    expect(h.now()).not.toBe(round[19])
  })

  it('shows the right song after songs got their match while it was on', async () => {
    const plain = list(6).map((t, i): Track => ({ id: 'imp:' + i, title: t.title, artist: t.artist, from: 'spotify' }))
    const h = await harness({}, Object.fromEntries(plain.map((t, i) => [t.id, { ...t, id: song(i).id, videoId: song(i).videoId }])))
    h.player.toggleShuffle()
    h.player.playAll(plain, 3)
    await h.wait()
    await h.player.next()
    await h.wait()
    const now = h.player.current()!
    h.player.toggleShuffle()
    expect(h.player.current()!.title).toBe(now.title)
    expect(h.s().queue.map(t => t.title)).toEqual(plain.map(t => t.title))
  })

  it('does not bring back a removed song, and keeps songs added with Play next', async () => {
    const h = await harness(), q = list(10)
    h.player.toggleShuffle()
    h.player.playAll(q, 0)
    const gone = h.queue()[4]
    h.player.dropFromQueue(4)
    h.player.playNext(song(77))
    expect(h.queue()[1]).toBe(song(77).id)
    h.player.toggleShuffle()
    expect(h.queue()).not.toContain(gone)
    expect(h.queue()).toEqual([q[0].id, song(77).id, ...ids(q.slice(1)).filter(id => id !== gone)])
  })
})

describe('after a restart', () => {
  it('is still on, and turning it off finds the order of the list', async () => {
    const a = await harness(), q = list(30)
    a.player.toggleShuffle()
    a.player.playAll(q, 5)
    await a.player.next()
    await a.wait(1000)
    const now = a.now()
    const b = await harness(a.disk)
    await b.player.restorePlayer()
    expect([b.s().shuffle, b.now(), b.queue()]).toEqual([true, now, a.queue()])
    b.player.toggleShuffle()
    expect([b.now(), b.queue()]).toEqual([now, ids(q)])
  })
  it('writes the queue only when it changed', async () => {
    const h = await harness()
    h.player.playAll(list(100), 0)
    await h.wait(1000)
    h.writes.length = 0
    h.player.pause(); await h.wait(1000); h.player.play(); await h.wait(1000); await h.player.next(); await h.wait(1000)
    expect(h.writes).not.toContain('player')
    expect(h.writes).toContain('place')
    expect(h.disk.place.index).toBe(1)
  })
  it('reads what Raag 1.6 saved', async () => {
    const h = await harness({ player: { queue: list(9), index: 4, repeat: 'all', volume: 1, autoplay: false, at: 61 } })
    await h.player.restorePlayer()
    expect([h.now(), h.s().repeat, h.s().autoplay, h.s().shuffle, h.player.clock.at]).toEqual([song(4).id, 'all', false, false, 61])
  })
})
