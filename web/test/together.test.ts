import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newer, nowAt, packed, unpacked } from '../src/lib/together'
import type { Track } from '../src/lib/types'

const song = (n: number, extra: Partial<Track> = {}): Track => ({ id: `yt:video00${n}`, videoId: `video00${n}`, title: `Song ${n}`, artist: 'Someone', duration: 200, ...extra })

describe('what devices tell each other', () => {
  it('knows where a song is by the other clock', () => {
    // The other clock is 5 s ahead. It said "10 s in" at its 105000, which is this clock's 100000.
    expect(nowAt({ at: 10, when: 105_000, playing: true, loading: false }, 5000, 102_000)).toBe(12)
    expect(nowAt({ at: 10, when: 105_000, playing: false, loading: false }, 5000, 102_000)).toBe(10)
    expect(nowAt({ at: 10, when: 105_000, playing: true, loading: true }, 5000, 102_000)).toBe(10)
  })
  it('settles on one of two presses at the same moment', () => {
    const a = { rev: 4, by: 'a' }, b = { rev: 4, by: 'b' }
    expect([newer(a, b), newer(b, a), newer(a, a), newer({ rev: 5, by: 'a' }, b)]).toEqual([false, true, false, true])
  })
  it('leaves out what only means something on this device', () => {
    const { queue, index } = packed([song(1, { localId: '77', art: 'raag://app/device-art/77' }), { id: 'local:9f', localId: '9f', title: 'Mine', artist: 'Me', art: 'https://appassets.androidplatform.net/device-art/9' }], 1)
    expect(index).toBe(1)
    expect(JSON.stringify(queue)).not.toMatch(/localId|device-art|local:/)
    expect(queue[1].id).toBe('imp:local9f')
  })
  it('sends the part of a long queue around the current song', () => {
    const { queue, index } = packed(Array.from({ length: 900 }, (_, i) => song(i)), 500)
    expect([queue.length, queue[index].title]).toEqual([300, 'Song 500'])
  })
  it('does not trust the shape of what arrives', () => {
    expect(unpacked('nonsense')).toEqual([])
    expect(unpacked([null, 4, {}, { id: 'x' }, { id: 'yt:a', title: 'A', videoId: '"><script>', art: 'javascript:1', duration: 'long' }])).toEqual([{ id: 'imp:yt:a', title: 'A', artist: '', album: undefined, duration: undefined, art: undefined, videoId: undefined, artistId: undefined, albumId: undefined }])
    expect(unpacked(packed([song(3)], 0).queue)[0]).toMatchObject({ id: 'yt:video003', videoId: 'video003', title: 'Song 3' })
  })
})

/** One device: the real stores, with a pretend shell and a pretend YouTube player that takes a second to start a song. */
async function world(me: string, other: string, wire: { to?: (data: any) => void }) {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async () => undefined, save: async () => {} }))
  const bridge = await import('../src/lib/bridge')
  const emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const event = (name: string, data: any) => emit(JSON.stringify({ type: 'event', name, data }))
  const engine = { id: '', at: 0, on: false, loads: [] as string[], follows: 0 }
  const state = (s: string) => event('ytm.state', { state: s, ad: false, videoId: engine.id })
  const ytm: Record<string, (p: any) => any> = {
    load: p => { engine.id = p.videoId; engine.at = p.at; engine.on = false; engine.loads.push(`${p.videoId}@${Math.round(p.at)}`); if (p.play !== false) setTimeout(() => { if (engine.id === p.videoId) { engine.on = true; state('playing') } }, 1000) },
    play: () => { engine.on = true; state('playing') }, pause: () => { engine.on = false; state('paused') },
    seek: p => { engine.at = p.at }, radio: () => [], follow: p => { if (p.videoId === engine.id) { engine.follows++; engine.at = p.at + (Date.now() - p.when) / 1000 } },
  }
  bridge.useWebStandIn((id, method, params) => {
    let result: any = null
    if (method === 'ytm') result = ytm[params.method]?.(params.params) ?? null
    if (method === 'link.send') wire.to?.(JSON.parse(JSON.stringify(params.data)))
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: true, result })))
  })
  const player = await import('../src/store/player'), link = await import('../src/store/link'), settings = await import('../src/store/settings')
  const tick = setInterval(() => { if (!engine.on) return; engine.at += 0.5; event('ytm.time', { at: engine.at, of: 200, videoId: engine.id, now: Date.now() }); if (engine.at >= 200) { engine.on = false; state('ended') } }, 500)
  const online = (on: boolean) => event('link.devices', { running: true, blocked: false, me, list: [{ id: other, name: 'Other', kind: 'mac', near: true, same: true, known: true, on, asking: '', code: '', offset: 0 }] })
  return { player, link, settings, engine, online, state, hear: (data: any) => event('link.message', { id: other, offset: 0, data }), title: () => player.current()?.title, status: () => player.usePlayer.getState().status, stop: () => clearInterval(tick) }
}

describe('two devices', () => {
  let a: Awaited<ReturnType<typeof world>>, b: typeof a, sent: { from: string; k: string }[]
  const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const apart = () => Math.abs(a.engine.at - b.engine.at)

  beforeEach(async () => {
    vi.useFakeTimers()
    const store = new Map<string, string>(), page = { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null, hidden: false }
    const win: any = { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout }
    vi.stubGlobal('window', win); vi.stubGlobal('document', page)
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
    sent = []
    const ab: any = {}, ba: any = {}
    a = await world('aa', 'bb', ab); b = await world('bb', 'aa', ba)
    ab.to = (d: any) => { sent.push({ from: 'a', k: d.k }); setTimeout(() => b.hear(d), 8) }
    ba.to = (d: any) => { sent.push({ from: 'b', k: d.k }); setTimeout(() => a.hear(d), 8) }
    a.online(true); b.online(true)
  })
  afterEach(() => { a.stop(); b.stop(); vi.useRealTimers(); vi.unstubAllGlobals() })

  const together = async () => { a.player.playAll([song(1), song(2), song(3)]); await run(5000); a.link.playTogether('bb'); await run(6000) }

  it('plays the same song at the same moment, and says little while doing so', async () => {
    await together()
    expect([a.title(), b.title(), a.status(), b.status()]).toEqual(['Song 1', 'Song 1', 'playing', 'playing'])
    expect(apart()).toBeLessThan(0.6)
    const before = sent.length
    await run(30_000)
    expect(sent.slice(before).every(m => m.k === 'beat')).toBe(true)
    expect(sent.length - before).toBeLessThan(14)
    expect(apart()).toBeLessThan(0.6)
  })
  it('follows buttons pressed on either device', async () => {
    await together()
    b.player.toggle(); await run(100)
    expect([a.status(), b.status(), a.engine.on, b.engine.on]).toEqual(['paused', 'paused', false, false])
    a.player.toggle(); await run(3000)
    expect([a.status(), b.status()]).toEqual(['playing', 'playing'])
    void b.player.next(); await run(5000)
    expect([a.title(), b.title(), a.status(), b.status()]).toEqual(['Song 2', 'Song 2', 'playing', 'playing'])
    b.player.seek(120); await run(5000)
    expect(a.engine.at).toBeGreaterThan(120)
    expect(apart()).toBeLessThan(0.6)
    b.player.cycleRepeat(); b.player.dropFromQueue(2); await run(100)
    expect([a.player.usePlayer.getState().repeat, a.player.usePlayer.getState().queue.length]).toEqual(['all', 2])
  })
  it('moves on once when a song ends on both', async () => {
    await together()
    a.player.seek(196); await run(12_000)
    expect([a.title(), b.title()]).toEqual(['Song 2', 'Song 2'])
    expect([a.engine.loads.filter(l => l.startsWith('video002')).length, b.engine.loads.filter(l => l.startsWith('video002')).length]).toEqual([1, 1])
  })
  it('does not fight when YouTube stops one of them', async () => {
    await together()
    b.engine.on = false; b.state('paused'); await run(20_000)
    expect([a.status(), b.status(), b.engine.on, !!b.link.useLink.getState().held]).toEqual(['playing', 'paused', false, true])
    // Pressing play joins in where the other one is by now, and does not pull it back.
    const at = a.engine.at; b.player.toggle(); await run(3000)
    expect([a.status(), b.status(), b.link.useLink.getState().held]).toEqual(['playing', 'playing', ''])
    expect(a.engine.at).toBeGreaterThan(at + 2)
    expect(apart()).toBeLessThan(1.6)
  })
  it('goes on alone after leaving, or when the other one disappears', async () => {
    await together()
    b.link.leave('aa'); await run(100)
    expect([a.link.useLink.getState().together, b.link.useLink.getState().together]).toEqual([[], []])
    a.player.toggle(); await run(100)
    expect([a.status(), b.status()]).toEqual(['paused', 'playing'])
    a.player.toggle(); await run(100); a.link.playTogether('bb'); await run(4000)
    a.online(false); b.online(false); b.player.seek(197); await run(8000)
    expect(b.title()).toBe('Song 2')
  })
  it('has the last song ready on the other device, without making a sound there', async () => {
    b.settings.change({ pickUp: true })
    a.player.playAll([song(1), song(2)], 1); await run(40_000); a.player.toggle(); await run(500)
    expect([b.title(), b.status(), b.engine.on]).toEqual(['Song 2', 'paused', false])
    expect(b.player.clock.at).toBeGreaterThan(38)
    b.player.toggle(); await run(3000)
    expect([b.status(), b.engine.id]).toEqual(['playing', 'video002'])
    // Someone is listening here now, so a song on the other device changes nothing.
    a.player.playAll([song(5)]); await run(3000)
    expect(b.title()).toBe('Song 2')
  })
  it('leaves this device alone unless asked, and can move the music over', async () => {
    a.player.playAll([song(1), song(2)]); await run(10_000)
    expect(b.title()).toBeUndefined()
    b.link.continueHere('aa'); await run(3000)
    expect([a.status(), b.status(), b.title()]).toEqual(['paused', 'playing', 'Song 1'])
    expect(b.engine.at).toBeGreaterThan(9)
  })
})

it('asks Android for permission when a switch needs it, and then moves the music', async () => {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async () => undefined, save: async () => {} }))
  const asked: string[] = [], native: any = {}
  let allowed = false
  const outputs = () => ({ many: false, panel: true, ask: !allowed, list: [{ id: allowed ? 'route:1' : 'audio:2', name: 'Phone speaker', kind: 'builtin', on: false, joins: false, level: null }] })
  native.postMessage = (raw: string) => {
    const m = JSON.parse(raw)
    asked.push(m.params.id ? m.method + ' ' + m.params.id : m.method)
    queueMicrotask(() => native.onmessage({ data: JSON.stringify({ type: 'reply', id: m.id, ok: allowed || m.method !== 'outputs.allow', result: outputs(), error: 'Not allowed' }) }))
  }
  vi.stubGlobal('window', { raagNative: native, setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
  const link = await import('../src/store/link'), wait = () => new Promise(r => setTimeout(r, 5))
  await link.lookAtOutputs()
  link.playOn(link.useOutputs.getState().list[0], true); await wait()
  expect(asked).toEqual(['outputs', 'outputs.allow'])
  allowed = true
  link.playOn(link.useOutputs.getState().list[0], true); await wait()
  link.playOn(link.useOutputs.getState().list[0], true); await wait()
  expect(asked).toEqual(['outputs', 'outputs.allow', 'outputs.allow', 'outputs.play route:1', 'outputs.play route:1'])
  vi.unstubAllGlobals()
})
