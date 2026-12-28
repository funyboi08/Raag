import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const song = (n: number) => ({ id: 'yt:' + n, videoId: String(n), title: 'Song ' + n, artist: 'A' })
async function harness({ away = false, cellular = false, stored = {} as Record<string, { value: unknown; at: number }>, breakAt = '' } = {}) {
  vi.resetModules()
  vi.stubGlobal('navigator', { onLine: !away, connection: { type: cellular ? 'cellular' : 'wifi' } })
  const disk = new Map(Object.entries(stored)), asked: string[] = []
  vi.doMock('../src/lib/pages', () => ({ pages: { read: async (k: string) => disk.get(k), write: async (k: string, value: unknown) => void disk.set(k, { value, at: Date.now() }) } }))
  const bridge = await import('../src/lib/bridge'), emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  bridge.useWebStandIn((id, method, p: any) => {
    if (method !== 'ytm') return
    asked.push(p.method + ':' + (p.params.id ?? p.params.next ?? ''))
    const broken = !!breakAt && p.params.next === breakAt
    const result = p.method === 'library' ? [{ id: 'VLa' }, { id: 'VLb' }] : p.method === 'collection' ? { id: p.params.id, tracks: [song(1)], next: p.params.id === 'VLa' ? 'a2' : undefined, shelves: [] } : { tracks: [song(2)], next: p.params.next === 'a2' ? 'a3' : undefined }
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: !broken, result, error: 'No' })))
  })
  const { readAhead } = await import('../src/lib/ahead'), { useAway } = await import('../src/lib/online')
  useAway.setState({ away })
  return { readAhead: () => readAhead(0), asked, disk }
}
beforeEach(() => {
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
})
afterEach(() => vi.unstubAllGlobals())

it('keeps every playlist of the account whole', async () => {
  const h = await harness()
  expect(await h.readAhead()).toBe(2)
  expect(h.asked).toEqual(['library:', 'collection:VLa', 'more:a2', 'more:a3', 'collection:VLb'])
  expect(h.disk.get('coll:VLa')!.value).toMatchObject({ tracks: [song(1), song(2), song(2)] })
  expect((h.disk.get('coll:VLa')!.value as any).next).toBeUndefined()
})
it('leaves alone what it read today, and reads again what is old or was cut off', async () => {
  const h = await harness({ stored: { 'coll:VLa': { value: { tracks: [] }, at: Date.now() - 1000 }, 'coll:VLb': { value: { tracks: [], next: 'x' }, at: Date.now() } } })
  await h.readAhead()
  expect(h.asked).toEqual(['library:', 'collection:VLb'])
})
it('keeps no half list', async () => {
  const h = await harness({ breakAt: 'a3' })
  expect(await h.readAhead()).toBe(1)
  expect(h.disk.has('coll:VLa')).toBe(false)
})
it('does nothing without internet or on mobile data', async () => {
  for (const o of [{ away: true }, { cellular: true }]) { const h = await harness(o); expect(await h.readAhead()).toBe(0); expect(h.asked).toEqual([]) }
})
