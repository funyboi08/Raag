import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const song = { id: 'yt:aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', title: 'Song', artist: 'A' }
const premium = { ready: true, failed: false, signedIn: true, name: 'E', photo: '', premium: true, keeps: true, id: 'e' }
async function open(last?: object) {
  vi.resetModules()
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'raag.name' && last ? JSON.stringify(last) : null), setItem() {}, removeItem() {} })
  const { useUI } = await import('../src/store/ui'), { askDownload } = await import('../src/components/save'), { useDownloads } = await import('../src/store/downloads')
  return { useUI, ask: () => askDownload({ title: 'Song', tracks: [song], page: { videoId: song.videoId } }), line: () => useDownloads.getState().list.map(t => t.videoId) }
}
beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout, matchMedia: () => ({ matches: true, addEventListener() {} }) })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {}, style: { setProperty() {} } }, querySelector: () => null })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
})
afterEach(() => vi.unstubAllGlobals())

it('downloads in Raag right after opening, when this account could the last time', async () => {
  const h = await open({ signedIn: true, premium: true, keeps: true })
  h.ask()
  expect(h.line()).toEqual(['aaaaaaaaaaa'])
  expect(h.useUI.getState().sheet).toBeNull()
})
it('waits for the answer when it does not know the account yet, and then downloads', async () => {
  const h = await open()
  h.ask()
  expect(h.line()).toEqual([])
  expect(h.useUI.getState().sheet).toBeNull()      // No word about another app.
  h.useUI.setState({ account: premium })
  expect(h.line()).toEqual(['aaaaaaaaaaa'])
})
it('explains what is needed when the account has no Premium', async () => {
  const h = await open()
  h.ask()
  h.useUI.setState({ account: { ...premium, premium: false, keeps: false } })
  expect(h.line()).toEqual([])
  expect(h.useUI.getState().sheet).toMatchObject({ name: 'save', title: 'Song' })
})
