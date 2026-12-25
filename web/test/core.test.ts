import { archivePage, audiusTracks, freeUrl, isFree, sourceOf, STATIONS } from '../src/lib/free'
import { packed, unpacked } from '../src/lib/together'
import { describe, expect, it } from 'vitest'
import { parseApplePage, parseListFile, parseSpotifyEmbed, readLink } from '../src/lib/importers'
import { bestMatch, GOOD_MATCH, normalise, score, savedCopy } from '../src/lib/match'
import { heading, spring, stretch } from '../src/lib/motion'
import { tooSlow } from '../src/lib/pace'
import { clockText, parseClock } from '../src/lib/text'
import * as parse from '../src/ytm/parse'
import { choose } from '../src/lib/art'
import { currentPrahar, filmTracks, inRaag, PRAHARS } from '../src/lib/prahar'
import { opensForAll } from '../src/lib/lastHome'

const artist = (text: string, id = 'UC1') => ({ text, navigationEndpoint: { browseEndpoint: { browseId: id, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } })
const album = (text: string, id = 'MPREb_1') => ({ text, navigationEndpoint: { browseEndpoint: { browseId: id } } })
const dot = { text: ' • ' }
const col = (...runs: object[]) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } })
const row = (id: string, title: string, ...by: object[]) => ({ musicResponsiveListItemRenderer: { playlistItemData: { videoId: id }, flexColumns: [col({ text: title }), col(...by)] } })

describe('clock', () => {
  it('round-trips', () => { expect(parseClock('4:29')).toBe(269); expect(clockText(269)).toBe('4:29'); expect(clockText(3723)).toBe('1:02:03') })
  it('rejects text', () => { expect(parseClock('999m plays')).toBeUndefined(); expect(parseClock('2023')).toBeUndefined() })
})

describe('keeping pace', () => {
  const at = (ms: number) => Array<number>(90).fill(ms)
  it('drops the blur only when scrolling falls behind the screen', () => {
    expect(tooSlow(at(29), 16.7)).toBe(true)
    expect(tooSlow(at(17), 16.7)).toBe(false)
    expect(tooSlow(at(16.7), 8.3)).toBe(false)   // A 120 Hz screen scrolling at 60.
    expect(tooSlow(at(33.4), 33.4)).toBe(false)  // Battery saver.
  })
})

describe('matching', () => {
  const want = { title: 'Kesariya', artist: 'Pritam, Arijit Singh, Amitabh Bhattacharya', duration: 268 }
  it('accepts the same song under a film-credit title', () => {
    expect(score(want, { title: 'Kesariya (From "Brahmastra")', artist: 'Arijit Singh', duration: 269 })).toBeGreaterThan(0.9)
  })
  it('prefers the original to a remix or cover', () => {
    const real = { title: 'Kesariya (From "Brahmastra")', artist: 'Arijit Singh', duration: 269 }
    expect(bestMatch(want, [{ title: 'Kesariya (Lofi Remix)', artist: 'Arijit Singh', duration: 268 }, real, { title: 'Kesariya - Cover', artist: 'Someone', duration: 270 }])).toBe(real)
  })
  it('returns nothing rather than a wrong song', () => {
    expect(bestMatch(want, [{ title: 'Channa Mereya', artist: 'Arijit Singh', duration: 289 }])).toBeUndefined()
    expect(score(want, { title: 'Kesariya Balam', artist: 'Allah Jilai Bai', duration: 400 })).toBeLessThan(GOOD_MATCH)
  })
  it('keeps Devanagari vowel signs and drops Latin accents', () => { expect(normalise('केसरिया')).toBe('केसरिया'); expect(normalise('Beyoncé')).toBe('beyonce') })
})

describe('links', () => {
  it('recognises each service', () => {
    expect(readLink('https://music.youtube.com/playlist?list=PLabc&si=x')).toEqual({ service: 'ytmusic', browseId: 'VLPLabc' })
    expect(readLink('https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1')).toMatchObject({ service: 'spotify', url: 'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M' })
    expect(readLink('https://music.apple.com/in/playlist/x/pl.f4d1?l=hi')).toEqual({ service: 'apple', url: 'https://music.apple.com/in/playlist/x/pl.f4d1' })
    expect(readLink('https://music.amazon.in/user-playlists/abc')).toMatchObject({ service: 'amazon' })
  })
  it('refuses look-alike hosts and other pages', () => {
    for (const bad of ['https://open.spotify.com.evil.example/playlist/abc', 'https://notyoutube.com/playlist?list=PL1', 'https://music.amazon.evil.example/x', 'https://open.spotify.com/track/1', 'hello', '']) expect(readLink(bad)).toBeUndefined()
  })
})

describe('importing', () => {
  it('reads a Spotify embed page', () => {
    const page = { props: { pageProps: { state: { data: { entity: { type: 'playlist', name: 'Hits', coverArt: { sources: [{ url: 'c' }] }, trackList: [{ title: 'Stop The Wedding!', subtitle: 'Ashe,\u00a0Finneas', duration: 198840, entityType: 'track' }, { title: 'An episode', entityType: 'episode' }] } } } } } }
    const r = parseSpotifyEmbed(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(page)}</script>`, 'u')!
    expect(r).toMatchObject({ name: 'Hits', art: 'c', partial: false }); expect(r.tracks).toHaveLength(1)
    expect(r.tracks[0]).toMatchObject({ title: 'Stop The Wedding!', artist: 'Ashe, Finneas', duration: 199 })
  })
  it('reads an Apple Music page', () => {
    const page = { data: [{ data: { sections: [{ itemKind: 'containerDetailHeaderLockup', items: [{ title: 'Today’s Hits' }] }, { itemKind: 'trackLockup', items: [{ title: 'Housewife', duration: 208810, subtitleLinks: [{ title: 'Tate McRae' }], tertiaryLinks: [{ title: 'Housewife - Single' }], artwork: { dictionary: { url: 'https://x/{w}x{h}bb.{f}' } } }] }] } }] }
    const r = parseApplePage(`<script type="application/json" id="serialized-server-data">${JSON.stringify(page)}</script>`, 'u')!
    expect(r.name).toBe('Today’s Hits'); expect(r.tracks[0]).toMatchObject({ title: 'Housewife', artist: 'Tate McRae', duration: 209, art: 'https://x/300x300bb.jpg' })
  })
  it('returns undefined for a page it cannot read', () => { expect(parseSpotifyEmbed('<html>', 'u')).toBeUndefined(); expect(parseApplePage('<html>', 'u')).toBeUndefined() })
  it('reads quoted CSV with millisecond durations', () => {
    const r = parseListFile('my_mix.csv', '\ufeff"Track Name","Artist Name(s)","Album Name","Track Duration (ms)"\r\n"Hey, ""You""","A;B","Alb","180000"\r\n')
    expect(r.name).toBe('my mix'); expect(r.tracks[0]).toMatchObject({ title: 'Hey, "You"', artist: 'A, B', album: 'Alb', duration: 180 })
  })
  it('reads M3U and plain lists', () => {
    expect(parseListFile('a.m3u', '#EXTM3U\n#EXTINF:200,Mohit Chauhan - Tum Se Hi\nx.mp3').tracks[0]).toMatchObject({ title: 'Tum Se Hi', artist: 'Mohit Chauhan', duration: 200 })
    expect(parseListFile('a.txt', '1. A. R. Rahman - Kun Faya Kun\nIlahi').tracks.map(t => [t.title, t.artist])).toEqual([['Kun Faya Kun', 'A. R. Rahman'], ['Ilahi', '']])
  })
})

describe('YouTube Music pages', () => {
  it('names the artist on songs listed under an artist', () => {
    const nav = artist('Arijit Singh', 'UC9').navigationEndpoint
    const [top] = parse.shelves([{ musicCardShelfRenderer: { title: { runs: [{ text: 'Arijit Singh', navigationEndpoint: nav }] }, subtitle: { runs: [{ text: 'Artist' }] }, contents: [row('v1', 'Sitaare', { text: 'Song' }, dot, { text: '4:03' }), row('v2', 'Duet', artist('Shreya Ghoshal'))] } }])
    expect(top.items.map(i => i.track?.artist)).toEqual([undefined, 'Arijit Singh', 'Shreya Ghoshal'])
  })
  it('reads a song row', () => {
    const c = parse.rowItem(row('v1', 'Kesariya', artist('Arijit Singh'), dot, album('Brahmastra'), dot, { text: '4:29' }).musicResponsiveListItemRenderer)!
    expect(c.track).toMatchObject({ id: 'yt:v1', artist: 'Arijit Singh', album: 'Brahmastra', duration: 269, artistId: 'UC1', albumId: 'MPREb_1' })
  })
  it('does not take the type label or play count as the artist', () => {
    const c = parse.rowItem(row('v1', 'X', { text: 'Video' }, dot, { text: 'Some Channel' }, dot, { text: '12m views' }).musicResponsiveListItemRenderer)!
    expect(c.track!.artist).toBe('Some Channel')
  })
  it('fills album rows from the header and finds the next page', () => {
    const r = parse.collection({ contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ musicResponsiveHeaderRenderer: { title: { runs: [{ text: 'Rockstar' }] }, straplineTextOne: { runs: [{ text: 'A.R. Rahman' }] }, thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'cov' }] } } } } }] } } } }], secondaryContents: { sectionListRenderer: { contents: [{ musicShelfRenderer: { contents: [row('v1', 'Kun Faya Kun'), { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'T' } } } }] } }] } } } } }, 'MPREb_9')
    expect(r).toMatchObject({ kind: 'album', title: 'Rockstar', next: 'T' }); expect(r.tracks[0]).toMatchObject({ artist: 'A.R. Rahman', art: 'cov', album: 'Rockstar' })
  })
  it('groups loose search results by kind', () => {
    const loose = (r: object) => ({ itemSectionRenderer: { contents: [r] } })
    const artistRow = { musicResponsiveListItemRenderer: { navigationEndpoint: artist('A. R. Rahman', 'UC9').navigationEndpoint, flexColumns: [col({ text: 'A. R. Rahman' })] } }
    const r = parse.search({ contents: { tabbedSearchResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [loose(row('v1', 'Kun Faya Kun', artist('A. R. Rahman'))), loose(artistRow), loose(row('v2', 'Ilahi', artist('Pritam')))] } } } }] } } })
    expect(r.map(s => [s.title, s.items.length])).toEqual([['Songs', 2], ['Artists', 1]])
  })
  it('reads what to offer while typing: words, then songs and artists', () => {
    const word = (...parts: string[]) => ({ searchSuggestionRenderer: { suggestion: { runs: parts.map(text => ({ text })) } } }), part = (...contents: object[]) => ({ searchSuggestionsSectionRenderer: { contents } })
    const who = { musicResponsiveListItemRenderer: { navigationEndpoint: artist('Arijit Singh', 'UC7').navigationEndpoint, flexColumns: [col({ text: 'Arijit Singh' })] } }
    const r = parse.suggestions({ contents: [part(word('arij', 'it singh'), word('arij', 'it singh'), word('arijit sad songs')), part(who, row('v1', 'Tum Hi Ho', artist('Arijit Singh')))] })
    expect(r.words).toEqual(['arijit singh', 'arijit sad songs']); expect(r.items.map(i => [i.kind, i.title])).toEqual([['artist', 'Arijit Singh'], ['song', 'Tum Hi Ho']])
    expect(parse.suggestions({})).toEqual({ words: [], items: [] })
  })
  it('lists each category once and finds its covers before the page has finished arriving', () => {
    const tile = (t: string) => ({ musicNavigationButtonRenderer: { buttonText: { runs: [{ text: t }] }, clickCommand: { browseEndpoint: { browseId: 'cat', params: t } } } })
    const page = { contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ gridRenderer: { items: [tile('Focus'), tile('Monsoon')] } }, { gridRenderer: { items: [tile('Chill'), tile('Focus')] } }] } } } }] } } }
    expect(parse.moods(page).map(m => m.title)).toEqual(['Focus', 'Monsoon', 'Chill'])
    const cover = (n: string) => `{"thumbnail":{"thumbnails":[{"url":"https://a/${n}\\u003dw226"},{"url":"https://a/${n}\\u003dw544"}]}}`
    expect(parse.covers(`{"x":[${cover('1')},${cover('1')},${cover('2')},{"thumbnail":{"thumbnails":[{"url":"https://a/3`)).toEqual(['https://a/1=w544', 'https://a/2=w544'])
    expect(parse.covers('')).toEqual([])
    expect(choose(['a', 'b'], new Set(['a']))).toBe('b')
    expect(choose(['a'], new Set(['a']))).toBe('a')
  })
  it('survives an empty answer', () => { expect(parse.home({})).toEqual({ shelves: [], next: undefined }); expect(parse.collection({}, 'VL1').tracks).toEqual([]); expect(parse.lyrics({})).toBeNull() })
})

describe('motion', () => {
  it('springs keep the speed of the finger and end exactly in place', () => {
    const calm = spring(0, 300), thrown = spring(0, 300, 3)
    expect([calm[0], calm.at(-1), thrown.at(-1)]).toEqual([0, 300, 300])
    expect(Math.max(calm.length, thrown.length)).toBeLessThanOrEqual(73)
    expect(Math.abs(thrown[1] - 50)).toBeLessThan(25)      // 3 px a millisecond is 50 px a frame.
    expect(thrown[3]).toBeGreaterThan(calm[3])
    expect(Math.max(...calm)).toBeLessThan(330)
  })
  it('lets speed carry a thing over, and an edge give less the further it is pulled', () => {
    expect(heading(100, 0)).toBe(100); expect(heading(100, 1)).toBeGreaterThan(250); expect(heading(100, -1)).toBeLessThan(0)
    expect(stretch(200) - stretch(100)).toBeLessThan(stretch(100)); expect(stretch(-50)).toBe(-stretch(50))
  })
})

describe('saved copies', () => {
  const saved = [{ title: 'Tum Hi Ho', artist: 'Arijit Singh', duration: 262, localId: '1' }, { title: 'Tum Hi Ho (Remix)', artist: 'Arijit Singh', duration: 261, localId: '2' }, { title: 'Kesariya', artist: '', duration: 268, localId: '3' }]
  it('finds the same recording', () => { expect(savedCopy({ title: 'Tum Hi Ho', artist: 'Mithoon, Arijit Singh', duration: 263 }, saved)?.localId).toBe('1') })
  it('needs the exact title and artist when no length is known', () => { expect(savedCopy({ title: 'Tum Hi Ho', artist: 'Arijit Singh' }, saved)?.localId).toBe('1') })
  it('leaves other versions, lengths and artists alone', () => {
    expect(savedCopy({ title: 'Tum Hi Ho (Live)', artist: 'Arijit Singh', duration: 262 }, saved)).toBeUndefined()
    expect(savedCopy({ title: 'Tum Hi Ho', artist: 'Arijit Singh', duration: 300 }, saved)).toBeUndefined()
    expect(savedCopy({ title: 'Tum Hi Ho', artist: 'Someone Else', duration: 262 }, saved)).toBeUndefined()
    expect(savedCopy({ title: 'Kesariya', artist: 'Arijit Singh', duration: 268 }, saved)).toBeUndefined()
    expect(savedCopy({ title: 'Tum Hi Ho Bandhu', artist: 'Arijit Singh' }, saved)).toBeUndefined()
  })
})

describe('raags of the day', () => {
  it('has one for every hour, each with a note and film songs', () => {
    for (let h = 0; h < 24; h++) { const p = currentPrahar(new Date(2026, 0, 1, h, 59)); expect(h >= p.from && h < p.from + 3).toBe(true) }
    for (const p of PRAHARS) { expect(p.why && p.hear).toBeTruthy(); expect(filmTracks(p).length).toBeGreaterThan(1) }
    expect(new Set(PRAHARS.flatMap(filmTracks).map(t => t.id)).size).toBe(PRAHARS.flatMap(p => p.films).length)
  })
  it('keeps songs that name the raag, in any spelling, unless hardly any do', () => {
    const p = PRAHARS.find(p => p.raag === 'Bageshri')!, t = (title: string) => ({ id: title, title, artist: '' })
    const named = ['Raag Bageshree: Vilambit', 'Raga Bageshri', 'Bageshwari, Teentaal', 'Bagesri'].map(t)
    expect(inRaag(p, [...named, t('Tum Hi Ho')])).toEqual(named)
    expect(inRaag(p, [t('Tum Hi Ho'), named[0]])).toHaveLength(2)
  })
})

describe('leaving an account', () => {
  it('drops only the playlists that need it', () => {
    const c = (id: string, kind: 'playlist' | 'album' | 'artist' = 'playlist') => ({ id, kind, title: '', subtitle: '' })
    expect([c('VLPLmine'), c('VLLM'), c('VLRDTMAK5uy'), c('VLRDCLAK5uy'), c('raag:liked'), c('raag:of:Yaman'), c('MPREb_1', 'album'), c('UC1', 'artist')].map(opensForAll)).toEqual([false, false, false, true, true, true, true, true])
  })
})

describe('free music', () => {
  it('only makes addresses on the sites it knows', () => {
    expect(freeUrl('audius:YZv07')).toBe('https://api.audius.co/v1/tracks/YZv07/stream')
    expect(freeUrl('archive:some-item/01 Raga Yaman #1.mp3')).toBe('https://archive.org/download/some-item/01%20Raga%20Yaman%20%231.mp3')
    expect(freeUrl('radio:raagam')).toMatch(/^https:.*m3u8$/)
    for (const bad of ['https://evil.example/a.mp3', 'audius:../x', 'archive:item/../../x.mp3', 'archive:../x.mp3', 'radio:nothing-here', 'archive:item/x.exe']) expect(freeUrl(bad)).toBeUndefined()
    expect(STATIONS.every(s => isFree('radio:' + s.key) && s.url.startsWith('https://'))).toBe(true)
  })
  it('leaves out Audius songs that are locked or run for an hour', () => {
    const t = (id: string, extra = {}) => ({ id, title: 'A <b>song</b>', user: { name: 'Someone' }, duration: 200, artwork: { '480x480': 'https://a.example/x.jpg' }, ...extra })
    expect(audiusTracks([t('aaaa'), t('bbbb', { is_stream_gated: true }), t('cccc', { duration: 7300 }), t('dddd', { is_delete: true }), null])).toEqual([
      { id: 'audius:aaaa', free: 'audius:aaaa', title: 'A song', artist: 'Someone', album: 'Audius', duration: 200, art: 'https://a.example/x.jpg' }])
  })
  it('lists each song of a recording once, with its licence', () => {
    const page = archivePage('item', { metadata: { title: 'Raga Yaman', creator: ['A', 'B'], licenseurl: 'https://creativecommons.org/licenses/by-nc/4.0/' }, files: [
      { name: '01 One.flac', format: 'Flac' }, { name: '01 One_64kb.mp3', format: '64Kbps MP3', length: '61' }, { name: '01 One.mp3', format: 'VBR MP3', length: '1:01', title: 'One' }, { name: '02_Two.mp3', format: 'VBR MP3', length: '1:00:05' }] })
    expect(page).toMatchObject({ id: 'free:item', subtitle: 'A, B', description: 'From the Internet Archive, shared under the CC BY-NC 4.0 licence.', art: undefined })
    expect(page.tracks.map(t => [t.free, t.title, t.duration])).toEqual([['archive:item/01 One.mp3', 'One', 61], ['archive:item/02_Two.mp3', '02 Two', 3605]])
  })
  it('says where a song plays from', () => {
    expect([{ videoId: 'x' }, { free: 'audius:aaaa' }, { free: 'archive:item/a.mp3' }, { free: 'radio:raagam', album: 'All India Radio' }, { localId: '1', videoId: 'x' }].map(t => sourceOf({ id: '', title: '', artist: '', ...t }).name))
      .toEqual(['YouTube Music', 'Audius', 'Internet Archive', 'All India Radio', 'this device'])
  })
  it('travels to another device by its short name', () => {
    const t = { id: 'audius:aaaa', free: 'audius:aaaa', title: 'A', artist: 'B' }
    expect(unpacked(packed([t], 0).queue)[0]).toMatchObject(t)
    expect(unpacked([{ id: 'x', title: 'A', free: 'https://evil.example/a.mp3' }])[0]).not.toHaveProperty('free')
  })
})
