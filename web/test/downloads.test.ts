import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../src/lib/types'
import { titleFor } from '../src/ytm/parse'

const free = (n: number): Track => ({ id: `audius:trk0${n}`, free: `audius:trk0${n}`, title: `Free ${n}`, artist: 'Artist', duration: 200 })
const yt = (n: number): Track => ({ id: `yt:vid${n}`, videoId: `vid${n}`, title: `Song ${n}`, artist: 'Artist' })
const radio: Track = { id: 'radio:air', free: 'radio:air', title: 'All India Radio', artist: 'Live' }

async function harness({ away = false, cellular = false, wifiOnly = true, saved = undefined as Track[] | undefined, reply = (_m: string, _p: any): any => null } = {}) {
  vi.resetModules()
  const disk = new Map<string, unknown>([['downloads', saved]])
  vi.doMock('../src/lib/db', () => ({ load: async (k: string) => disk.get(k), save: async (k: string, v: unknown) => void disk.set(k, v) }))
  const net = { type: cellular ? 'cellular' : 'wifi', fns: [] as (() => void)[], addEventListener(_: string, fn: () => void) { this.fns.push(fn) } }
  vi.stubGlobal('navigator', { onLine: !away, connection: net })
  const bridge = await import('../src/lib/bridge'), emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  const calls: { method: string; params: any }[] = []
  bridge.useWebStandIn((id, method, p: any) => {
    const m = method === 'ytm' ? 'ytm.' + p.method : method, params = method === 'ytm' ? p.params : p
    calls.push({ method: m, params })
    let result: any, error: string | undefined
    try { result = reply(m, params) } catch (e) { error = (e as Error).message }
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: !error, result, error })))
  })
  const event = (name: string, data: any) => emit(JSON.stringify({ type: 'event', name, data }))
  const d = await import('../src/store/downloads'), { useLibrary } = await import('../src/store/library'), { useAway } = await import('../src/lib/online'), { useUI } = await import('../src/store/ui'), { useSettings, change } = await import('../src/store/settings')
  change({ wifiDownloads: wifiOnly })
  useAway.setState({ away })
  const wait = () => new Promise(r => setTimeout(r, 0))
  const asked = () => calls.filter(c => c.method === 'song.fetch').map(c => c.params.id)
  return { ...d, ...(await import('../src/store/youtube')), useLibrary, useAway, useSettings, change, event, wait, calls, asked, disk, net, line: () => d.useDownloads.getState().list.map(t => t.id), kept: () => useLibrary.getState().kept, said: () => useUI.getState().toast?.text }
}

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null, hidden: false })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) })
})
afterEach(() => vi.unstubAllGlobals())

describe('downloading free songs', () => {
  it('fetches them one after the other, and lists each once it is complete', async () => {
    const h = await harness()
    expect(h.download([free(1), free(2), free(1), yt(1), radio])).toBe(2)
    await h.wait()
    expect(h.asked()).toEqual([free(1).free])
    expect(h.calls.find(c => c.method === 'song.fetch')!.params.url).toMatch(/^https:\/\/api\.audius\.co\//)
    expect(h.kept()).toEqual([])
    h.event('song.part', { id: free(1).free, part: 40 })
    expect(h.useDownloads.getState().part).toBe(0.4)
    h.event('song.kept', { id: free(1).free })
    await h.wait()
    expect(h.asked()).toEqual([free(1).free, free(2).free])
    expect(h.kept()).toEqual([{ ...free(1), saved: true }])
    h.event('song.kept', { id: free(2).free })
    expect(h.line()).toEqual([])
    expect(h.said()).toBe('2 songs are saved on this Mac')
    expect(h.disk.get('downloads')).toEqual([])
  })

  it('does not fetch a song again that was saved after it was heard', async () => {
    const h = await harness()
    h.useLibrary.setState({ kept: [free(1)] })
    expect(h.isDownloaded(free(1))).toBe(false)
    expect(h.download([free(1)])).toBe(0)
    expect(h.isDownloaded(free(1))).toBe(true)
    expect(h.asked()).toEqual([])
    expect(h.kept()).toHaveLength(1)
  })

  it('gives a song that does not come a second chance after the others, and then says so', async () => {
    vi.useFakeTimers()
    const h = await harness()
    h.download([free(1), free(2)])
    h.event('song.failed', { id: free(1).free })
    expect(h.line()).toEqual([free(2).id, free(1).id])
    vi.advanceTimersByTime(2000)
    h.event('song.kept', { id: free(2).free })
    expect(h.asked()).toEqual([free(1).free, free(2).free, free(1).free])
    h.event('song.failed', { id: free(1).free })
    vi.useRealTimers()
    expect(h.kept().map(t => t.id)).toEqual([free(2).id])
    expect(h.said()).toBe('1 song could not be downloaded. Try again later')
  })

  it('keeps its place when the connection drops, and goes on by itself', async () => {
    const h = await harness()
    h.download([free(1), free(2)])
    h.useAway.setState({ away: true })
    h.event('song.failed', { id: free(1).free })
    expect(h.line()).toEqual([free(1).id, free(2).id])
    expect(h.useDownloads.getState().wait).toBe('away')
    h.useAway.setState({ away: false })
    expect(h.asked()).toEqual([free(1).free, free(1).free])
  })

  it('waits for Wi-Fi on mobile data, until the phone is on Wi-Fi or the setting changes', async () => {
    const h = await harness({ cellular: true })
    h.download([free(1)])
    expect(h.asked()).toEqual([])
    expect(h.useDownloads.getState().wait).toBe('wifi')
    h.net.type = 'wifi'
    h.net.fns.forEach(fn => fn())
    expect(h.asked()).toEqual([free(1).free])
    const other = await harness({ cellular: true })
    other.download([free(1)])
    other.change({ wifiDownloads: false })
    expect(other.asked()).toEqual([free(1).free])
  })

  it('stops the song that is coming and the ones after it, and keeps what is here', async () => {
    const h = await harness()
    h.download([free(1), free(2), free(3)])
    h.event('song.kept', { id: free(1).free })
    h.stopDownloads()
    expect(h.calls.at(-1)).toMatchObject({ method: 'song.stop', params: { id: free(2).free } })
    expect(h.line()).toEqual([])
    expect(h.kept().map(t => t.id)).toEqual([free(1).id])
    // An answer that was already on its way changes nothing.
    h.event('song.failed', { id: free(2).free })
    expect(h.asked()).toHaveLength(2)
  })

  it('goes on after a restart with what was left', async () => {
    const h = await harness({ saved: [free(1), free(2)] })
    h.useLibrary.setState({ kept: [{ ...free(1), saved: true }] })
    await h.restoreDownloads()
    expect(h.asked()).toEqual([free(2).free])
  })

  it('stops when the disk is nearly full', async () => {
    const h = await harness({ reply: m => { if (m === 'song.fetch') throw new Error('full') } })
    h.download([free(1), free(2)])
    await h.wait()
    expect(h.line()).toEqual([])
    expect(h.asked()).toHaveLength(1)
    expect(h.said()).toMatch(/^Less than 1 GB/)
  })

  it('removes a download again, and never touches other songs', async () => {
    const h = await harness()
    h.useLibrary.setState({ kept: [{ ...free(1), saved: true }, free(2)] })
    h.dropDownloads([free(1), yt(1), radio])
    expect(h.calls.filter(c => c.method === 'song.drop').map(c => c.params.id)).toEqual([free(1).free])
    expect(h.kept().map(t => t.id)).toEqual([free(2).id])
  })
})

describe('songs that YouTube Music downloads here, with Premium', () => {
  /** `keep` answers when the test says so. */
  async function premium(o: Parameters<typeof harness>[0] = {}) {
    const h = await harness(o), { useUI } = await import('../src/store/ui'), bridge = await import('../src/lib/bridge')
    const emit = (globalThis as any).window.__raagEmit as (raw: string) => void, open = new Map<string, (error?: string) => void>()
    const calls: { method: string; params: any }[] = []
    bridge.useWebStandIn((id, method, p: any) => {
      const m = method === 'ytm' ? 'ytm.' + p.method : method, params = method === 'ytm' ? p.params : p
      calls.push({ method: m, params })
      const say = (error?: string) => emit(JSON.stringify({ type: 'reply', id, ok: !error, result: null, error }))
      if (m === 'ytm.keep') open.set(params.videoId, say); else queueMicrotask(() => say())
    })
    const sign = (keeps: boolean) => useUI.setState(u => ({ account: { ...u.account, ready: true, signedIn: true, premium: keeps, keeps } }))
    sign(true)
    const held = (songs: [Track, 'here' | 'coming' | 'gone'][], sure = true) => emit(JSON.stringify({ type: 'engine', data: { type: 'held', sure, songs: songs.map(([track, state]) => ({ track, state })) } }))
    const answer = async (n: number, error?: string) => { open.get(yt(n).videoId!)!(error); open.delete(yt(n).videoId!); await h.wait() }
    return { ...h, calls, sign, held, answer, keeps: () => calls.filter(c => c.method === 'ytm.keep').map(c => c.params.videoId) }
  }
  it('asks for one song at a time, together with free ones, and lists each under Downloads', async () => {
    const h = await premium()
    expect(h.download([yt(1), free(1), yt(2)])).toBe(3)
    expect(h.keeps()).toEqual(['vid1'])
    await h.answer(1)
    h.event('song.kept', { id: free(1).free })
    expect(h.keeps()).toEqual(['vid1', 'vid2'])
    await h.answer(2)
    expect(h.kept()).toEqual([{ ...yt(2), saved: true }, { ...free(1), saved: true }, { ...yt(1), saved: true }])
    expect(h.isDownloaded(yt(1))).toBe(true)
    expect(h.said()).toMatch(/^3 songs are saved/)
  })
  it('offers nothing without Premium', async () => {
    const h = await premium()
    h.sign(false)
    expect(h.download([yt(1)])).toBe(0)
    h.keepPlayed(yt(1))
    expect(h.line()).toEqual([])
    expect(h.keeps()).toEqual([])
  })
  it('does not ask twice for a song that YouTube Music does not offer, and says so', async () => {
    const h = await premium()
    h.download([yt(1), yt(2)])
    await h.answer(1, 'none')
    await h.answer(2)
    expect(h.keeps()).toEqual(['vid1', 'vid2'])
    expect(h.said()).toContain('does not offer one of these songs')
    expect(h.kept().map(t => t.id)).toEqual([yt(2).id])
  })
  it('keeps what was played quietly, after what was asked for', async () => {
    const h = await premium()
    h.keepPlayed(yt(1)); h.keepPlayed(yt(2)); h.keepPlayed(yt(2))
    h.download([yt(3)])
    expect(h.line()).toEqual([yt(3).id, yt(1).id, yt(2).id])
    await h.answer(1)
    expect(h.kept()).toEqual([yt(1)])      // Kept, and not listed as a download.
    expect(h.said()).toBeUndefined()
    await h.answer(3)
    expect(h.keeps()).toEqual(['vid1', 'vid3', 'vid2'])
  })
  it('keeps nothing that was only played when that is switched off', async () => {
    const h = await premium()
    h.change({ keepPlayed: false })
    h.keepPlayed(yt(1))
    expect(h.line()).toEqual([])
  })
  it('believes YouTube Music about its own songs, but not an empty list too early', async () => {
    const h = await premium()
    h.useLibrary.setState({ kept: [{ ...yt(1), saved: true }, free(1)] })
    h.held([], false)
    expect(h.kept()).toHaveLength(2)
    h.held([[yt(1), 'gone'], [yt(2), 'here'], [yt(3), 'coming']])
    expect(h.kept().map(t => t.id)).toEqual([yt(2).id, free(1).id])
  })
  it('takes a song away in YouTube Music too, and does not list it again while that happens', async () => {
    const h = await premium()
    h.useLibrary.setState({ kept: [{ ...yt(1), saved: true }, { ...yt(2), saved: true }] })
    h.dropDownloads([yt(1)])
    expect(h.calls.find(c => c.method === 'ytm.unkeep')!.params).toEqual({ videoIds: ['vid1'] })
    h.held([[yt(1), 'here'], [yt(2), 'here']])
    expect(h.kept().map(t => t.id)).toEqual([yt(2).id])
    h.held([[yt(2), 'here']])
    h.held([[yt(1), 'here'], [yt(2), 'here']])      // Downloaded once more, on YouTube's own page.
    expect(h.kept().map(t => t.id)).toEqual([yt(1).id, yt(2).id])
  })
  it('waits after a restart until the account is known', async () => {
    const h = await premium({ saved: [yt(1)] })
    h.sign(false)
    await h.restoreDownloads()
    expect(h.keeps()).toEqual([])
    h.sign(true)
    expect(h.keeps()).toEqual(['vid1'])
  })
})

describe('putting a list in YouTube Music, to download it there', () => {
  const many = Array.from({ length: 120 }, (_, i) => yt(i))
  it('makes one playlist and sends every song', async () => {
    const h = await harness({ reply: (m, p) => (m === 'ytm.make' ? 'PLnew' : p.videoIds?.length) }), made: string[] = [], told: number[] = []
    expect(await h.putOnYouTube('Road trip', [...many, free(1)], undefined, id => made.push(id), n => told.push(n))).toBe('PLnew')
    expect(made).toEqual(['PLnew'])
    expect(told).toEqual([50, 100, 120])
    expect(h.calls.filter(c => c.method === 'ytm.make')).toHaveLength(1)
    expect(h.calls.filter(c => c.method === 'ytm.add').flatMap(c => c.params.videoIds)).toEqual(many.map(t => t.videoId))
  })
  it('uses the playlist it made before, and makes a new one if that is gone', async () => {
    const h = await harness({ reply: (m, p) => { if (m === 'ytm.make') return 'PLnew'; if (p.playlist === 'PLgone') throw new Error('No'); return p.videoIds.length } })
    expect(await h.putOnYouTube('A', many, 'PLold', () => {}, () => {})).toBe('PLold')
    expect(h.calls.some(c => c.method === 'ytm.make')).toBe(false)
    expect(await h.putOnYouTube('A', many, 'PLgone', () => {}, () => {})).toBe('PLnew')
  })
  it('leaves out a song that YouTube Music no longer has, and sends the others', async () => {
    const got = new Set<string>()
    const h = await harness({ reply: (m, p) => { if (m === 'ytm.make') return 'PLnew'; if (p.videoIds.includes('vid7')) throw new Error('No'); p.videoIds.forEach((v: string) => got.add(v)); return p.videoIds.length } })
    await h.putOnYouTube('A', many, undefined, () => {}, () => {})
    expect(got.size).toBe(119)
  })
  it('gives up soon when nothing works', async () => {
    const h = await harness({ reply: m => { if (m === 'ytm.make') return 'PLnew'; throw new Error('Not today') } })
    await expect(h.putOnYouTube('A', many, undefined, () => {}, () => {})).rejects.toThrow('Not today')
    expect(h.calls.length).toBeLessThan(25)
  })
  it('remembers which playlist belongs to which list', async () => {
    const h = await harness()
    expect(h.copies.of('liked')).toBeUndefined()
    h.copies.keep('liked', 'PL1'); h.copies.keep('x', 'PL2'); h.copies.keep(undefined, 'PL3')
    expect([h.copies.of('liked'), h.copies.of('x'), h.copies.of(undefined)]).toEqual(['PL1', 'PL2', undefined])
  })
  it('gives it a title that YouTube Music takes', () => {
    expect(titleFor(' <b>Road</b> trip ')).toBe('bRoad/b trip')
    expect(titleFor('<>')).toBe('Raag')
    expect(titleFor('x'.repeat(300))).toHaveLength(150)
  })
})
