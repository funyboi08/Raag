import { describe, expect, it } from 'vitest'
import { answerFor, held, idOf, offered } from '../src/ytm/held'
import * as parse from '../src/ytm/parse'

/** YouTube's own way of naming things: a type, the length of the id, the id, and a number for the kind. */
const key = (id: string, kind = 1) => encodeURIComponent(btoa(String.fromCharCode(0x12, id.length) + id + String.fromCharCode(0x20, kind, 0x28, 1)))
const NOW = 1_800_000_000_000, DAY = 86_400
const song = (id: string, { state = 'DOWNLOAD_STATE_COMPLETE', action = 'OFFLINE_VIDEO_POLICY_ACTION_OK', until = NOW / 1000 + DAY, moved = 'TRANSFER_STATE_COMPLETE' } = {}) => ({
  musicTrack: { [key(id)]: { videoId: id, title: 'Title ' + id, artistNames: 'Someone', albumTitle: 'Album', lengthMs: '228400', thumbnailDetails: { thumbnails: [{ url: 'small' }, { url: 'large' }] } } },
  downloadStatusEntity: { [key(id, 2)]: { downloadState: state } },
  offlineVideoPolicy: { [key(id, 3)]: { action, expirationTimestamp: String(until) } },
  transfer: { [key(id, 4)]: { transferState: moved, cotn: 'c0tn' } },
  playbackData: { [key(id, 5)]: { playerResponseJson: '{"videoDetails":{"videoId":"' + id + '"}}' } },
})
const all = (...songs: ReturnType<typeof song>[]) => songs.reduce((a, b) => Object.fromEntries(Object.keys(a).map(k => [k, { ...(a as any)[k], ...(b as any)[k] }])) as any)

describe('what YouTube Music has downloaded here', () => {
  it('reads the song that a code belongs to', () => {
    expect(idOf('EgswRFM1allRZWl3MCB4KAE%3D')).toBe('0DS5jYQeiw0')
    expect(idOf('%%%')).toBe('')
  })
  it('lists songs with their state, and never one that YouTube no longer allows', () => {
    const e = all(song('aaaaaaaaaaa'), song('bbbbbbbbbbb', { state: 'DOWNLOAD_STATE_DOWNLOAD_IN_PROGRESS' }), song('ccccccccccc', { until: NOW / 1000 - 1 }), song('ddddddddddd', { action: 'OFFLINE_VIDEO_POLICY_ACTION_DISABLE' }), song('eeeeeeeeeee', { state: 'DOWNLOAD_STATE_USER_DELETED' }))
    expect(held(e, NOW).map(h => [h.track.videoId, h.state])).toEqual([['aaaaaaaaaaa', 'here'], ['bbbbbbbbbbb', 'coming'], ['ccccccccccc', 'gone'], ['ddddddddddd', 'gone']])
    expect(held(e, NOW)[0].track).toEqual({ id: 'yt:aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', title: 'Title aaaaaaaaaaa', artist: 'Someone', album: 'Album', duration: 228, art: 'large' })
    expect(held(undefined, NOW)).toEqual([])
  })
  it('plays only what is complete and still allowed', () => {
    expect(answerFor(song('aaaaaaaaaaa'), 'aaaaaaaaaaa', NOW)).toEqual({ videoDetails: { videoId: 'aaaaaaaaaaa' }, cotn: 'c0tn' })
    expect(answerFor(song('aaaaaaaaaaa'), 'zzzzzzzzzzz', NOW)).toBeUndefined()
    expect(answerFor(song('aaaaaaaaaaa', { until: 1 }), 'aaaaaaaaaaa', NOW)).toBeUndefined()
    expect(answerFor(song('aaaaaaaaaaa', { moved: 'TRANSFER_STATE_TRANSFERRING' }), 'aaaaaaaaaaa', NOW)).toBeUndefined()
    expect(answerFor(undefined, 'aaaaaaaaaaa', NOW)).toBeUndefined()
  })
  it('presses Download only where YouTube Music offers it for that very song', () => {
    const to = { clickTrackingParams: 'x', offlineVideoEndpoint: { videoId: 'aaaaaaaaaaa', onAddCommand: { getDownloadActionCommand: { videoId: 'aaaaaaaaaaa' } } } }
    const r = { a: [{ menu: { menuServiceItemDownloadRenderer: { serviceEndpoint: to } } }] }
    expect(offered(r, 'aaaaaaaaaaa')).toBe(to)
    expect(offered(r, 'bbbbbbbbbbb')).toBeUndefined()
    expect(offered({}, 'aaaaaaaaaaa')).toBeUndefined()
  })
})

describe('long lists in parts', () => {
  const row = (id: string) => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: id }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song ' + id }] } } }] } })
  const tab = (content: any) => ({ contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [content] } } } }] } } })
  const token = [{ nextContinuationData: { continuation: 'more' } }]
  it('reads the first part of a list or a grid, and where the next one is', () => {
    const p = parse.part(tab({ musicShelfRenderer: { contents: [row('a'), row('b')], continuations: token } }))
    expect(p.items.map(i => i.track?.videoId)).toEqual(['a', 'b'])
    expect(p.next).toBe('more')
    const tile = { musicTwoRowItemRenderer: { title: { runs: [{ text: 'List' }] }, navigationEndpoint: { browseEndpoint: { browseId: 'VLPLx' } } } }
    expect(parse.part(tab({ itemSectionRenderer: { contents: [{ gridRenderer: { items: [tile], continuations: token } }] } }))).toMatchObject({ items: [{ id: 'VLPLx', kind: 'playlist' }], next: 'more' })
    expect(parse.part({ continuationContents: { gridContinuation: { items: [tile] } } })).toMatchObject({ items: [{ id: 'VLPLx' }], next: undefined })
  })
  it('reads the chosen tab, not the first one', () => {
    const r = tab({ musicShelfRenderer: { contents: [row('library')] } })
    r.contents.singleColumnBrowseResultsRenderer.tabs.push({ tabRenderer: { selected: true, content: { sectionListRenderer: { contents: [{ musicShelfRenderer: { contents: [row('upload')] } }] } } } } as any)
    expect(parse.part(r).items.map(i => i.track?.videoId)).toEqual(['upload'])
  })
  it('reads the parts after it, in a search too', () => {
    expect(parse.part({ continuationContents: { musicShelfContinuation: { contents: [row('c')], continuations: token } } })).toMatchObject({ items: [{ id: 'yt:c' }], next: 'more' })
    expect(parse.part({})).toEqual({ items: [], next: undefined })
    const found = parse.search({ contents: { tabbedSearchResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ musicShelfRenderer: { title: { runs: [{ text: 'Songs' }] }, contents: [row('a')], continuations: token } }] } } } }] } } })
    expect(found).toMatchObject([{ title: 'Songs', next: 'more' }])
  })
  it('opens an artist from the library on the artist’s own page', () => {
    const r = { musicResponsiveListItemRenderer: { flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Artist' }] } } }], navigationEndpoint: { browseEndpoint: { browseId: 'MPLAUCabc' } } } }
    expect(parse.part(tab({ musicShelfRenderer: { contents: [r] } })).items[0]).toMatchObject({ kind: 'artist', id: 'UCabc' })
  })
})
