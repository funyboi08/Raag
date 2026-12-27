import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Heard } from '../src/lib/taste'
import type { Track } from '../src/lib/types'

const yt = (key: string, title: string, artist: string): Track => ({ id: 'yt:' + key, videoId: key, title, artist, duration: 200 })
const PLAIN = Array.from({ length: 12 }, (_, i) => yt('plain0' + i, 'Song ' + i, 'Plain ' + i))
const SAD = Array.from({ length: 10 }, (_, i) => yt('sadsad' + i, `Dard ${i}`, 'Blue ' + i)), PARTY = Array.from({ length: 10 }, (_, i) => yt('partyy' + i, `Party ${i}`, 'Loud ' + i))
const ids = (q: Track[]) => q.map(t => t.id)

async function harness({ history = true, radios = {}, saved = {} }: { history?: boolean; radios?: Record<string, Track[]>; saved?: Record<string, any> } = {}) {
  vi.resetModules()
  const old: Heard[] = [...SAD, ...PARTY].map((t, i) => ({ id: 'yt:old' + i, title: 'Old ' + t.title, artist: t.artist, of: 200, s: 200, end: 'done', by: 'me', at: Date.now() - 5 * 86_400_000 + i * 300_000 }))
  const disk: Record<string, any> = { ...(history && { heard: old }), ...saved }
  vi.doMock('../src/lib/db', () => ({ load: async (k: string) => structuredClone(disk[k]), save: async (k: string, v: any) => { disk[k] = structuredClone(v) } }))
  const bridge = await import('../src/lib/bridge'), emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const asked: string[] = [], loads: string[] = []
  bridge.useWebStandIn((id, method, params) => {
    let result: any = method === 'device.list' ? [] : null
    if (method === 'ytm' && params.method === 'radio') { asked.push(params.params.videoId); result = radios[params.params.videoId] ?? [] }
    if (method === 'ytm' && params.method === 'load' && params.params.play !== false) loads.push(params.params.videoId)
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: true, result })))
  })
  const player = await import('../src/store/player'), taste = await import('../src/store/taste'), { useLibrary } = await import('../src/store/library'), { useSettings } = await import('../src/store/settings'), { useAway } = await import('../src/lib/online')
  await useLibrary.getState().restore()
  await taste.restoreTaste()
  const s = () => player.usePlayer.getState(), wait = (ms = 30) => vi.advanceTimersByTimeAsync(ms), engine = (data: any) => emit(JSON.stringify({ type: 'engine', data }))
  /** The song starts, and is heard for so long. */
  const listen = async (seconds: number, ad = false) => {
    await wait()
    const videoId = player.current()!.videoId
    engine({ type: 'state', state: 'playing', ad, videoId })
    for (let t = 1; t <= seconds; t++) { await wait(1000); engine({ type: 'time', at: ad ? 0 : t, of: 200, videoId }) }
  }
  const end = async () => { engine({ type: 'state', state: 'ended', ad: false, videoId: player.current()!.videoId }); await wait() }
  return { player, taste, useLibrary, useSettings, useAway, s, wait, listen, end, asked, loads, disk, engine, now: () => player.current()?.id, coming: () => s().queue.slice(s().index + 1), notes: () => taste.useTaste.getState().heard.slice(history ? 20 : 0).map(h => [h.id, h.end, h.s, h.by]) }
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 28, 20) })
  const store = new Map<string, string>()
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null, hidden: false })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const START = yt('start0', 'Kesariya', 'Someone')
const pool = SAD.flatMap((t, i) => [PARTY[i], t])

describe('what Raag notes', () => {
  it('keeps how long each song was really heard, once for each time', async () => {
    const h = await harness({ history: false })
    h.player.playAll(PLAIN, 0)
    await h.listen(5); void h.player.next()
    await h.listen(12, true); await h.listen(40); void h.player.next()      // The ad does not count.
    await h.listen(200); await h.end()
    expect(h.notes().map(([id, end, s]) => [id, end, Math.round((s as number) / 5) * 5])).toEqual([[PLAIN[0].id, 'skip', 5], [PLAIN[1].id, 'skip', 40], [PLAIN[2].id, 'done', 200]])
    await h.wait(5000)
    expect(h.disk.heard).toHaveLength(3)
  })
  it('lists a song in Recently played after 10 seconds', async () => {
    const h = await harness({ history: false })
    h.player.playAll(PLAIN, 0)
    await h.listen(5); void h.player.next(); await h.listen(12)
    expect(ids(h.useLibrary.getState().recents)).toEqual([PLAIN[1].id])
  })
  it('does not note a song that never started', async () => {
    const h = await harness({ history: false })
    h.player.playAll(PLAIN, 0); await h.wait(); void h.player.next(); await h.wait(); void h.player.next(); await h.wait()
    expect(h.notes()).toEqual([])
  })
  it('forgets all of it, and nothing else', async () => {
    const h = await harness()
    h.useLibrary.getState().like(PLAIN[0])
    h.taste.forgetTaste()
    await h.wait(5000)
    expect([h.disk.heard, h.useLibrary.getState().liked.length, h.taste.smart()]).toEqual([[], 1, false])
  })
})

describe('choosing the next song', () => {
  it('goes on exactly as before with too little history, or with the switch off', async () => {
    for (const off of [false, true]) {
      const h = await harness({ history: off, radios: { start0: [START, ...pool] } })
      if (off) h.useSettings.setState({ smart: false })
      await h.player.playSong(START)
      expect(ids(h.s().queue)).toEqual([START.id, ...ids(pool)])
      await h.listen(5); void h.player.next(); await h.listen(5); void h.player.next(); await h.wait()
      expect(ids(h.s().queue)).toEqual([START.id, ...ids(pool)])
      expect(Object.values(h.s().auto).every(why => why === '')).toBe(true)
    }
  })
  it('fills the queue with a reason for each song', async () => {
    const h = await harness({ radios: { start0: [START, ...pool] } })
    await h.player.playSong(START)
    expect(h.coming().length).toBeGreaterThanOrEqual(20)
    expect(h.coming().every(t => h.s().auto[t.id])).toBe(true)
    expect(h.s().auto[START.id]).toBeUndefined()
  })
  it('follows the mood: two skipped party songs bring sad ones', async () => {
    const h = await harness({ radios: { start0: [START, ...pool] } })
    await h.player.playSong(START)
    await h.listen(200); await h.end()
    // Make the next two party songs, whatever came first.
    const party = h.coming().filter(t => /Party/.test(t.title)), sad = h.coming().filter(t => /Dard/.test(t.title))
    h.player.usePlayer.setState(s => ({ queue: [...s.queue.slice(0, s.index), ...party.slice(0, 2), ...party.slice(2), ...sad] }))
    await h.wait()
    h.player.jump(h.s().index); await h.listen(6); void h.player.next()
    if (!/Party/.test(h.player.current()!.title)) h.player.jump(h.s().queue.findIndex((t, i) => i > h.s().index && /Party/.test(t.title)))
    await h.listen(6); void h.player.next()
    await h.wait()
    expect([h.player.current()!, ...h.coming().slice(0, 5)].every(t => !/^Party/.test(t.title))).toBe(true)
    expect(h.asked).toContain('start0')      // It looked for more like the song that was finished.
  })
  it('keeps the next song after a finished one, because the player has it ready', async () => {
    const h = await harness({ radios: { start0: [START, ...pool] } })
    await h.player.playSong(START)
    for (let k = 0; k < 3; k++) { await h.listen(200); const next = h.coming()[0].id; await h.end(); expect(h.now()).toBe(next) }
  })
  it('never moves songs of a playlist, or songs added with Play next', async () => {
    const h = await harness({ radios: Object.fromEntries(PLAIN.map(t => [t.videoId!, pool])) })
    h.player.playAll(PLAIN.slice(0, 5), 0)
    await h.listen(5); void h.player.next(); await h.listen(5); void h.player.next(); await h.listen(5)
    expect(ids(h.s().queue)).toEqual(ids(PLAIN.slice(0, 5)))
    void h.player.next(); await h.listen(5); void h.player.next(); await h.listen(25)      // The last one: songs are added in good time.
    expect(ids(h.s().queue.slice(0, 5))).toEqual(ids(PLAIN.slice(0, 5)))
    expect(h.coming().length).toBeGreaterThan(5)
    const later = h.coming()[6]
    h.player.playNext(later); h.player.playNext(PLAIN[8])
    expect(ids(h.coming().slice(0, 2))).toEqual([PLAIN[8].id, later.id])
    expect(ids(h.s().queue).filter(id => id === later.id)).toHaveLength(1)
    await h.listen(3); void h.player.next(); await h.listen(3)
    expect([h.now(), h.coming()[0].id]).toEqual([PLAIN[8].id, later.id])
  })
  it('leaves its own songs in place when shuffle is turned on and off', async () => {
    const h = await harness({ radios: { plain04: pool } })
    h.player.playAll(PLAIN.slice(0, 5), 4)
    await h.listen(25)
    const autos = ids(h.coming())
    h.player.playNext(PLAIN[9]); h.player.playNext(PLAIN[10])
    h.player.toggleShuffle()
    expect(ids(h.coming().slice(2))).toEqual(autos)
    h.player.toggleShuffle()
    expect(ids(h.coming())).toEqual([PLAIN[10].id, PLAIN[9].id, ...autos])
  })
  it('drops a song at once after Less like this, for good', async () => {
    const h = await harness({ radios: { start0: [START, ...pool] } })
    await h.player.playSong(START)
    await h.listen(200); await h.end(); await h.listen(3)
    const now = h.player.current()!, other = h.coming()[3]
    h.player.lessLike(other)
    expect(ids(h.s().queue)).not.toContain(other.id)
    h.player.lessLike(now)
    await h.wait()
    expect(h.now()).not.toBe(now.id)
    await h.player.playSong(START); await h.wait()
    expect(ids(h.coming()).filter(id => id === now.id || id === other.id)).toEqual([])
    h.useLibrary.getState().like(other)      // A heart takes it back.
    await h.player.playSong(START); await h.wait()
    expect(ids(h.coming())).toContain(other.id)
  })
  it('lets only the leading device choose', async () => {
    const h = await harness({ radios: { start0: [START, ...pool] } })
    await h.player.playSong(START)
    h.player.others.leads = () => false
    const before = ids(h.s().queue)
    await h.listen(5); void h.player.next(); await h.wait()
    expect(ids(h.s().queue)).toEqual(before)
  })
  it('knows its own songs again after a restart', async () => {
    const h = await harness({ radios: { start0: [START, ...pool] } })
    await h.player.playSong(START); await h.listen(30); await h.wait(5000)
    const b = await harness({ saved: h.disk })
    await b.player.restorePlayer()
    expect([ids(b.s().queue), b.s().auto]).toEqual([ids(h.s().queue), h.s().auto])
  })
  it('chooses only songs on this device without internet', async () => {
    const free = (i: number): Track => ({ id: 'audius:free0' + i, free: 'audius:free0' + i, title: 'Free ' + i, artist: 'F' + i, duration: 200 })
    const h = await harness({ saved: { kept: Array.from({ length: 6 }, (_, i) => free(i)) } })
    h.useLibrary.setState({ kept: Array.from({ length: 6 }, (_, i) => free(i)) })
    h.useAway.setState({ away: true })
    await h.player.playSong(free(0)); await h.wait()
    expect(ids(h.coming()).sort()).toEqual([1, 2, 3, 4, 5].map(i => free(i).id))
  })
})
