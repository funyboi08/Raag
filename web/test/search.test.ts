import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Card, Found } from '../src/lib/types'

const kept = new Map<string, unknown>()
async function open() {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async (k: string) => kept.get(k), save: async (k: string, v: unknown) => void kept.set(k, v) }))
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { getElementById: () => null })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
  const { useLibrary } = await import('../src/store/library')
  await useLibrary.getState().restore()
  return useLibrary
}
const words = (title: string): Found => ({ kind: 'words', id: 'words:' + title.toLowerCase(), title })
const card = (id: string, kind: Card['kind']): Card => ({ kind, id, title: id, subtitle: '' })

describe('recent searches', () => {
  beforeEach(() => kept.clear())
  const ids = (lib: Awaited<ReturnType<typeof open>>) => lib.getState().searches.map(f => f.id)

  it('puts the newest first and lists nothing twice', async () => {
    const lib = await open()
    for (const f of [words('Arijit'), card('yt:a', 'song'), words('arijit')]) lib.getState().searched(f)
    expect(ids(lib)).toEqual(['words:arijit', 'yt:a'])
  })
  it('keeps 50 at most', async () => {
    const lib = await open()
    for (let i = 0; i < 60; i++) lib.getState().searched(words('w' + i))
    expect(ids(lib).length).toBe(50)
    expect(ids(lib)[0]).toBe('words:w59')
  })
  it('is still there after a restart, and can be removed one by one or all at once', async () => {
    let lib = await open()
    lib.getState().searched(words('one')); lib.getState().searched(card('UC1', 'artist'))
    await new Promise(r => setTimeout(r, 450))
    lib = await open()
    expect(ids(lib)).toEqual(['UC1', 'words:one'])
    lib.getState().unsearch('UC1')
    expect(ids(lib)).toEqual(['words:one'])
    lib.getState().unsearch()
    await new Promise(r => setTimeout(r, 450))
    expect(ids(await open())).toEqual([])
  })
  it('drops an account’s own playlists after signing out, and a playlist that was deleted', async () => {
    const lib = await open()
    const mine = lib.getState().create('Mine')
    for (const f of [words('one'), card('VLPLprivate', 'playlist'), card('VLRDCLAKpublic', 'playlist'), card('MPREb_1', 'album'), card('raag:' + mine.id, 'playlist')]) lib.getState().searched(f)
    lib.getState().leaveAccount()
    expect(ids(lib)).toEqual(['raag:' + mine.id, 'MPREb_1', 'VLRDCLAKpublic', 'words:one'])
    lib.getState().remove(mine.id)
    expect(ids(lib)).toEqual(['MPREb_1', 'VLRDCLAKpublic', 'words:one'])
  })
  it('opens a library from 1.6, which has no searches yet', async () => {
    kept.set('liked', [{ id: 'yt:x', title: 'X', artist: 'Y' }])
    const lib = await open()
    expect([lib.getState().searches, lib.getState().liked.length]).toEqual([[], 1])
  })
})
