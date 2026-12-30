import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../src/lib/types'
import * as parse from '../src/ytm/parse'

const yt = (n: number): Track => ({ id: `yt:vid${n}`, videoId: `vid${n}`, title: `Song ${n}`, artist: 'Artist' })
const free: Track = { id: 'audius:trk01', free: 'audius:trk01', title: 'Free', artist: 'Artist' }

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout: (...x: any[]) => (setTimeout as any)(...x), clearTimeout })
  vi.stubGlobal('document', { addEventListener() {}, documentElement: { dataset: {} }, querySelector: () => null, getElementById: () => null, hidden: false })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
})
afterEach(() => vi.unstubAllGlobals())

async function harness(answer: (method: string, params: any) => any) {
  vi.resetModules()
  vi.doMock('../src/lib/db', () => ({ load: async () => undefined, save: async () => {} }))
  const bridge = await import('../src/lib/bridge'), emit = (globalThis as any).window.__raagEmit as (raw: string) => void
  bridge.useWebStandIn((id, _, p: any) => {
    let result: any, error: string | undefined
    try { result = answer(p.method, p.params) } catch (e) { error = (e as Error).message }
    queueMicrotask(() => emit(JSON.stringify({ type: 'reply', id, ok: !error, result, error })))
  })
  return { ...(await import('../src/store/youtube')), useLibrary: (await import('../src/store/library')).useLibrary }
}

describe('adding to a playlist in Raag', () => {
  it('adds to an imported playlist, at the end, once', async () => {
    const { useLibrary } = await harness(() => null), lib = useLibrary.getState()
    const p = lib.keep({ name: 'Road trip', from: 'spotify', tracks: [yt(1), yt(2)] })
    expect(lib.addTo(p.id, [yt(3), free, yt(1)])).toBe(2)
    expect(lib.addTo(p.id, [yt(3)])).toBe(0)
    const now = useLibrary.getState().playlists[0]
    expect(now.tracks.map(t => t.id)).toEqual(['yt:vid1', 'yt:vid2', 'yt:vid3', free.id])
    expect(now.from).toBe('spotify')
  })
})

describe('adding to a playlist on YouTube Music', () => {
  it('sends only songs that YouTube Music has, each once, in parts', async () => {
    const sent: any[] = [], { addOnYouTube } = await harness((m, p) => { expect(m).toBe('add'); sent.push(p); return p.videoIds.length })
    const many = Array.from({ length: 120 }, (_, i) => yt(i))
    expect(await addOnYouTube('VLPL1', [...many, yt(0), free])).toBe(120)
    expect(sent.map(p => p.videoIds.length)).toEqual([50, 50, 20])
    expect(sent.every(p => p.playlist === 'VLPL1')).toBe(true)
  })
  it('passes on that YouTube Music refused', async () => {
    const { addOnYouTube } = await harness(() => { throw new Error('No') })
    await expect(addOnYouTube('VLPL1', [yt(1)])).rejects.toThrow('No')
  })
  it('names the playlist without VL and leaves out songs that are there', () => {
    expect(parse.addition('VLPL1', ['a'])).toEqual({ playlistId: 'PL1', actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'a', dedupeOption: 'DEDUPE_OPTION_DROP_DUPLICATE' }] })
  })
  it('counts what went in, and knows a refusal', () => {
    const one = { playlistEditVideoAddedResultData: { videoId: 'a', setVideoId: 'x' } }
    expect(parse.additions({ status: 'STATUS_SUCCEEDED', playlistEditResults: [one, {}] }, 2)).toBe(1)
    expect(parse.additions({ status: 'STATUS_SUCCEEDED', playlistEditResults: [] }, 2)).toBe(0)
    expect(parse.additions({ status: 'STATUS_SUCCEEDED' }, 2)).toBe(2)
    expect(parse.additions({ status: 'STATUS_FAILED' }, 2)).toBeUndefined()
    expect(parse.additions({}, 2)).toBeUndefined()
  })
})

describe('taking a song out of a playlist on YouTube Music', () => {
  const row = (videoId: string, spot?: string, menu?: string) => ({ musicResponsiveListItemRenderer: {
    flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song ' + videoId }] } } }], playlistItemData: { videoId, ...(spot ? { playlistSetVideoId: spot } : {}) },
    ...(menu ? { menu: { menuRenderer: { items: [{ menuNavigationItemRenderer: {} }, { menuServiceItemRenderer: { serviceEndpoint: { playlistEditEndpoint: { playlistId: 'PL1', actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: menu, removedVideoId: videoId }] } } } }] } } } : {}),
  } })
  it('reads which row a song is, and leaves it out where there is none', () => {
    const page = { continuationContents: { musicPlaylistShelfContinuation: { contents: [row('a', 'r1'), row('a', 'r2', 'm2'), row('b')] } } }, { tracks } = parse.moreTracks(page)
    expect(tracks.map(t => t.spot)).toEqual(['r1', 'm2', undefined])
    expect('spot' in tracks[2]).toBe(false)
  })
  it('asks for that one row', () => {
    expect(parse.removal('VLPL1', 'a', 'r1')).toEqual({ playlistId: 'PL1', actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: 'r1', removedVideoId: 'a' }] })
    expect(parse.removed({ status: 'STATUS_SUCCEEDED' })).toBe(true)
    expect(parse.removed({ status: 'STATUS_FAILED' })).toBe(false)
    expect(parse.removed(undefined)).toBe(false)
  })
  const twice = [{ ...yt(1), spot: 'r1' }, { ...yt(2), spot: 'r2' }, { ...yt(1), spot: 'r3' }, yt(4)]
  it('hides only the row that went, also while YouTube Music still lists it', async () => {
    const sent: any[] = [], { takeOffYouTube, stillThere } = await harness((m, p) => { sent.push([m, p]); return null })
    expect(stillThere(twice)).toBe(twice)
    await takeOffYouTube('VLPL1', twice[0])
    expect(sent).toEqual([['takeOut', { playlist: 'VLPL1', videoId: 'vid1', spot: 'r1' }]])
    expect(stillThere(twice).map(t => t.spot)).toEqual(['r2', 'r3', undefined])
  })
  it('keeps the row when YouTube Music refuses', async () => {
    const { takeOffYouTube, stillThere } = await harness(() => { throw new Error('No') })
    await expect(takeOffYouTube('VLPL1', twice[0])).rejects.toThrow('No')
    expect(stillThere(twice)).toHaveLength(4)
  })
})

describe('whose playlist it is', () => {
  const tile = (id: string, edit: boolean) => ({ musicTwoRowItemRenderer: { title: { runs: [{ text: id }] }, navigationEndpoint: { browseEndpoint: { browseId: id } }, menu: { menuRenderer: { items: [{ menuNavigationItemRenderer: { navigationEndpoint: edit ? { playlistEditorEndpoint: { playlistId: id } } : { shareEntityEndpoint: {} } } }] } } } })
  it('marks the ones with Edit in their menu', () => {
    const r = { contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ gridRenderer: { items: [tile('VLPLmine', true), tile('VLPLtheirs', false), { musicTwoRowItemRenderer: { title: { runs: [{ text: 'New playlist' }] } } }] } }] } } } }] } } }
    expect(parse.library(r).map(c => [c.id, c.own])).toEqual([['VLPLmine', true], ['VLPLtheirs', undefined]])
    expect(parse.library({})).toEqual([])
  })
  it('knows it from the page of the playlist too', () => {
    const head = { musicResponsiveHeaderRenderer: { title: { runs: [{ text: 'Mine' }] } } }
    const page = (first: any) => ({ contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [first] } } } }] } } })
    expect(parse.collection(page({ musicEditablePlaylistDetailHeaderRenderer: { header: head } }), 'VL1')).toMatchObject({ title: 'Mine', own: true })
    expect(parse.collection(page(head), 'VL1').own).toBeUndefined()
  })
})
