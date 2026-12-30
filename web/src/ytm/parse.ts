import { parseClock } from '../lib/text'
import type { Card, CardKind, Collection, Mood, Part, Shelf, Track, Suggestions } from '../lib/types'

/* YouTube Music answers with layout trees. These functions reduce them to plain songs and cards. */

type Any = any
interface Run { text: string; navigationEndpoint?: Any }

const text = (t: Any): string => (t?.runs ?? []).map((r: Run) => r.text).join('') || t?.simpleText || ''

export function art(t: Any): string | undefined {
  const list = t?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? t?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ?? t?.thumbnails
  return list?.at(-1)?.url
}

const pageType = (nav: Any): string =>
  nav?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? ''

function kindOf(nav: Any): CardKind | undefined {
  const p = pageType(nav), id: string = nav?.browseEndpoint?.browseId ?? ''
  if (/ALBUM|AUDIOBOOK/.test(p) || id.startsWith('MPRE')) return 'album'
  if (/PODCAST_SHOW/.test(p) || id.startsWith('MPSP')) return 'podcast'
  if (/ARTIST|USER_CHANNEL/.test(p) || /^(MPLA)?UC/.test(id)) return 'artist'
  if (/PLAYLIST/.test(p) || id.startsWith('VL')) return 'playlist'
  return undefined
}

const TYPE_WORDS = /^(song|video|album|single|ep|playlist|artist|episode|podcast|profile)$/i
const COUNTS = /^[\d.,]+\s?[a-z]*\s(plays|views|subscribers|monthly audience)$/i

/** Splits "Artist & Artist • Album • 4:29" into its groups, keeping the links on each run. */
function groups(runs: Run[]): Run[][] {
  const out: Run[][] = [[]]
  for (const r of runs) {
    if (/^\s*•\s*$/.test(r.text)) out.push([])
    else out[out.length - 1].push(r)
  }
  return out.filter(g => g.length)
}

function byline(runs: Run[]): Pick<Track, 'artist' | 'album' | 'duration' | 'artistId' | 'albumId'> {
  const out: ReturnType<typeof byline> = { artist: '' }
  let spare = ''
  for (const g of groups(runs)) {
    const label = g.map(r => r.text).join('').trim()
    const kinds = g.map(r => kindOf(r.navigationEndpoint))
    if (kinds.includes('artist') && !out.artist) {
      out.artist = label
      out.artistId = g[kinds.indexOf('artist')].navigationEndpoint.browseEndpoint.browseId
    } else if (kinds.includes('album')) {
      out.album = label
      out.albumId = g[kinds.indexOf('album')].navigationEndpoint.browseEndpoint.browseId
    } else if (parseClock(label)) out.duration = parseClock(label)
    else if (!spare && !TYPE_WORDS.test(label) && !COUNTS.test(label) && !/^\d{4}$/.test(label)) spare = label
  }
  out.artist ||= spare
  return out
}

/** The name of a row in a playlist: from Remove in its menu, or else from the row itself. */
const spotOf = (r: Any): string | undefined => (r.menu?.menuRenderer?.items ?? []).flatMap((m: Any) => m.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.actions ?? []).find((a: Any) => a.action === 'ACTION_REMOVE_VIDEO')?.setVideoId ?? r.playlistItemData?.playlistSetVideoId

export function rowItem(r: Any): Card | undefined {
  const cols: Run[][] = (r.flexColumns ?? []).map((c: Any) => c.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [])
  const title = (cols[0] ?? []).map(x => x.text).join('')
  if (!title) return undefined
  const nav = r.navigationEndpoint
  const linked = kindOf(nav)
  const others = cols.slice(1).flatMap((c, i) => (i ? [{ text: ' • ' }, ...c] : c))
  if (linked) {
    // The library has a page of its own for an artist, with only the songs you saved. The artist's real page says more.
    return { kind: linked, id: nav.browseEndpoint.browseId.replace(/^MPLAUC/, 'UC'), params: nav.browseEndpoint.params, title, subtitle: others.map(x => x.text).join(''), art: art(r.thumbnail) }
  }
  const play = r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint
  const videoId = r.playlistItemData?.videoId ?? play?.watchEndpoint?.videoId ?? cols[0]?.[0]?.navigationEndpoint?.watchEndpoint?.videoId
  if (!videoId) return undefined
  const by = byline(others)
  const fixed = parseClock(text(r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text))
  const spot = spotOf(r), track: Track = { id: 'yt:' + videoId, videoId, title, ...by, duration: fixed ?? by.duration, art: art(r.thumbnail), ...(spot ? { spot } : {}) }
  return { kind: 'song', id: track.id, title, subtitle: track.artist, art: track.art, track }
}

export function tileItem(r: Any): Card | undefined {
  const title = text(r.title)
  const runs: Run[] = r.subtitle?.runs ?? []
  const nav = r.navigationEndpoint
  const image = art(r.thumbnailRenderer)
  const linked = kindOf(nav)
  // Only a playlist that this account made has Edit in its menu.
  const own = linked === 'playlist' && r.menu?.menuRenderer?.items?.some((m: Any) => m.menuNavigationItemRenderer?.navigationEndpoint?.playlistEditorEndpoint)
  if (linked) return { kind: linked, id: nav.browseEndpoint.browseId, params: nav.browseEndpoint.params, title, subtitle: text(r.subtitle), art: image, ...(own ? { own: true } : {}) }
  const videoId = nav?.watchEndpoint?.videoId
  if (videoId) {
    const track: Track = { id: 'yt:' + videoId, videoId, title, ...byline(runs), art: image }
    return { kind: 'song', id: track.id, title, subtitle: track.artist, art: image, track }
  }
  const mix = nav?.watchPlaylistEndpoint?.playlistId
  return mix ? { kind: 'playlist', id: 'VL' + mix, title, subtitle: text(r.subtitle), art: image } : undefined
}

function queueItem(entry: Any): Track | undefined {
  const r = entry.playlistPanelVideoRenderer ?? entry.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer
  if (!r?.videoId) return undefined
  return { id: 'yt:' + r.videoId, videoId: r.videoId, title: text(r.title), ...byline(r.longBylineText?.runs ?? []), duration: parseClock(text(r.lengthText)), art: art(r.thumbnail) }
}

const present = <T>(x: T | undefined): x is T => x !== undefined

function items(list: Any[] = []): Card[] {
  return list.map(i => i.musicResponsiveListItemRenderer ? rowItem(i.musicResponsiveListItemRenderer) : i.musicTwoRowItemRenderer ? tileItem(i.musicTwoRowItemRenderer) : undefined).filter(present)
}

/** Where a row's "More" leads. */
const rest = (nav: Any) => (nav?.browseEndpoint?.browseId ? { more: { id: nav.browseEndpoint.browseId as string, params: nav.browseEndpoint.params as string | undefined } } : {})

const KIND_TITLES: [CardKind, string][] = [['song', 'Songs'], ['artist', 'Artists'], ['album', 'Albums'], ['playlist', 'Playlists'], ['podcast', 'Podcasts']]

export function shelves(sections: Any[] = []): Shelf[] {
  const out: Shelf[] = []
  // Unfiltered search sends each result as a loose row, with every kind mixed together.
  const loose = items(sections.flatMap(s => s.itemSectionRenderer?.contents ?? []))
  for (const s of sections) {
    if (s.musicCarouselShelfRenderer) {
      const c = s.musicCarouselShelfRenderer, h = c.header?.musicCarouselShelfBasicHeaderRenderer
      const list = items(c.contents)
      if (list.length) out.push({ title: text(h?.title), strap: text(h?.strapline) || undefined, layout: c.contents[0].musicResponsiveListItemRenderer ? 'songs' : 'cards', items: list, ...rest(h?.moreContentButton?.buttonRenderer?.navigationEndpoint) })
    } else if (s.musicShelfRenderer) {
      const list = items(s.musicShelfRenderer.contents), next = nextToken(s.musicShelfRenderer, s.musicShelfRenderer.contents)
      if (list.length) out.push({ title: text(s.musicShelfRenderer.title), layout: 'songs', items: list, ...(next ? { next } : {}), ...rest(s.musicShelfRenderer.bottomEndpoint) })
    } else if (s.gridRenderer) {
      const list = items(s.gridRenderer.items)
      if (list.length) out.push({ title: text(s.gridRenderer.header?.gridHeaderRenderer?.title), layout: 'cards', items: list })
    } else if (s.musicCardShelfRenderer) {
      const c = s.musicCardShelfRenderer, run = c.title?.runs?.[0], nav = run?.navigationEndpoint
      const top = tileItem({ title: c.title, subtitle: c.subtitle, navigationEndpoint: nav, thumbnailRenderer: c.thumbnail })
      // Under an artist, YouTube Music leaves the artist's own name off their songs.
      const by = top?.kind === 'artist' ? top.title : ''
      const under = items(c.contents).map(i => (by && i.track && !i.track.artist ? { ...i, subtitle: by, track: { ...i.track, artist: by } } : i))
      const list = [top, ...under].filter(present)
      if (list.length) out.push({ title: 'Top result', layout: 'songs', items: list })
    }
  }
  for (const [kind, title] of KIND_TITLES) {
    const list = loose.filter(i => i.kind === kind)
    if (list.length) out.push({ title, layout: 'songs', items: list })
  }
  return out
}

/** What the page shows. Your uploads share theirs with other tabs, so the chosen one counts. */
const firstTab = (r: Any) => { const tabs: Any[] = r.contents?.singleColumnBrowseResultsRenderer?.tabs ?? []; return (tabs.find(t => t.tabRenderer?.selected && t.tabRenderer.content) ?? tabs[0])?.tabRenderer?.content?.sectionListRenderer }

function nextToken(shelf: Any, list: Any[] = []): string | undefined {
  const ep = list.at(-1)?.continuationItemRenderer?.continuationEndpoint
  return ep?.continuationCommand?.token
    ?? ep?.commandExecutorCommand?.commands?.find((c: Any) => c.continuationCommand)?.continuationCommand?.token
    ?? shelf?.continuations?.[0]?.nextContinuationData?.continuation
}

export function home(r: Any): { shelves: Shelf[]; next?: string } {
  const list = firstTab(r) ?? r.continuationContents?.sectionListContinuation
  return { shelves: shelves(list?.contents), next: nextToken(list) }
}

export function search(r: Any): Shelf[] {
  return shelves(r.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents)
}

/** What to offer while someone is still typing: ways to finish the words, and the songs, artists and albums they most likely mean. */
export function suggestions(r: Any): Suggestions {
  const list: Any[] = (r.contents ?? []).flatMap((c: Any) => c.searchSuggestionsSectionRenderer?.contents ?? [])
  const words = list.map(c => text((c.searchSuggestionRenderer ?? c.historySuggestionRenderer)?.suggestion)).filter(Boolean)
  return { words: [...new Set(words)], items: items(list) }
}

const colour = (n: number | undefined) => '#' + ((n ?? 0) & 0xffffff).toString(16).padStart(6, '0')

export function moods(r: Any): Mood[] {
  const seen = new Set<string>()      // Signed in, the ones you like come first and then again in the full list.
  return (firstTab(r)?.contents ?? []).flatMap((s: Any) => s.gridRenderer?.items ?? []).map((i: Any) => {
    const b = i.musicNavigationButtonRenderer
    return { title: text(b?.buttonText), color: colour(b?.solid?.leftStripeColor), id: b?.clickCommand?.browseEndpoint?.browseId, params: b?.clickCommand?.browseEndpoint?.params }
  }).filter((m: Mood) => m.title && m.id && !seen.has(m.title) && seen.add(m.title))
}

/** The covers in the beginning of a page that is still arriving, so the text can stop anywhere. */
export function covers(start: string): string[] {
  const found = [...start.matchAll(/"thumbnails"\s*:\s*(\[[^\]]*\])/g)].map(m => { try { return art({ thumbnails: JSON.parse(m[1]) }) } catch { return undefined } })
  return [...new Set(found.filter(present))]
}

const songs = (cards: Card[]): Track[] => cards.map(c => c.track).filter(present)

export function collection(r: Any, id: string): Collection {
  const two = r.contents?.twoColumnBrowseResultsRenderer
  const side = two?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
  const head = side?.musicResponsiveHeaderRenderer
    ?? side?.musicEditablePlaylistDetailHeaderRenderer?.header?.musicResponsiveHeaderRenderer
    ?? r.header?.musicImmersiveHeaderRenderer ?? r.header?.musicVisualHeaderRenderer ?? r.header?.musicDetailHeaderRenderer
    ?? r.header?.musicHeaderRenderer
  const kind: CardKind = id.startsWith('MPRE') ? 'album' : id.startsWith('UC') ? 'artist' : id.startsWith('MPSP') ? 'podcast' : 'playlist'
  const sections: Any[] = two?.secondaryContents?.sectionListRenderer?.contents ?? firstTab(r)?.contents ?? []
  const main = sections.map(s => s.musicPlaylistShelfRenderer ?? (kind !== 'artist' ? s.musicShelfRenderer : undefined)).find(Boolean)
  const cover = art(head?.thumbnail) ?? art(head?.foregroundThumbnail)
  const by = text(head?.straplineTextOne) || text(head?.facepile?.avatarStackViewModel?.text) || ''
  let tracks = songs(items(main?.contents))
  // Album rows leave out the cover and, when it is the same for every song, the artist.
  if (kind === 'album') tracks = tracks.map(t => ({ ...t, art: t.art ?? cover, artist: t.artist || by, album: text(head?.title), albumId: id }))
  const others = shelves(sections.filter(s => (s.musicPlaylistShelfRenderer ?? s.musicShelfRenderer) !== main || !main))
  if (kind === 'artist' && !tracks.length) tracks = songs(others.find(s => s.layout === 'songs')?.items ?? [])
  return {
    id, kind, title: text(head?.title), subtitle: by || text(head?.subtitle), detail: by ? text(head?.subtitle) : text(head?.secondSubtitle) || undefined,
    description: text(head?.description?.musicDescriptionShelfRenderer?.description ?? head?.description) || undefined,
    art: cover, tracks, shelves: others, next: nextToken(main, main?.contents), ...(side?.musicEditablePlaylistDetailHeaderRenderer ? { own: true } : {}),
    list: id.startsWith('VL') ? id.slice(2) : /[?&]list=([\w-]+)/.exec(r.microformat?.microformatDataRenderer?.urlCanonical ?? '')?.[1],
  }
}

/** One part of a long list, whatever is in it, and how to ask for the part after it. */
export function part(r: Any): Part {
  const c = r.continuationContents, added = r.onResponseReceivedActions?.[0]?.appendContinuationItemsAction?.continuationItems
  const box = c?.musicPlaylistShelfContinuation ?? c?.musicShelfContinuation ?? c?.gridContinuation
  if (added || box) { const list = added ?? box.contents ?? box.items ?? []; return { items: items(list), next: nextToken(box, list) } }
  const boxes: Any[] = (firstTab(r)?.contents ?? []).flatMap((s: Any) => s.itemSectionRenderer?.contents ?? [s]).map((s: Any) => s.musicShelfRenderer ?? s.musicPlaylistShelfRenderer ?? s.gridRenderer).filter(Boolean)
  return { items: boxes.flatMap(b => items(b.contents ?? b.items)), next: boxes.map(b => nextToken(b, b.contents ?? b.items)).find(Boolean) }
}

/** The account's playlists. */
export const library = (r: Any): Card[] => part(r).items.filter(i => i.kind === 'playlist')

/* Changing a playlist. YouTube Music names it without the VL that its page has. */
export const addition = (playlist: string, videoIds: string[]) => ({ playlistId: playlist.replace(/^VL/, ''), actions: videoIds.map(v => ({ action: 'ACTION_ADD_VIDEO', addedVideoId: v, dedupeOption: 'DEDUPE_OPTION_DROP_DUPLICATE' })) })
/** Takes one row out. The same song can be in a playlist twice, so its row says which one is meant. */
export const removal = (playlist: string, videoId: string, spot: string) => ({ playlistId: playlist.replace(/^VL/, ''), actions: [{ action: 'ACTION_REMOVE_VIDEO', setVideoId: spot, removedVideoId: videoId }] })
export const removed = (r: Any): boolean => /SUCCEEDED/.test(r?.status ?? '')
/** YouTube Music refuses these signs in a title, and more than 150 letters. */
export const titleFor = (name: string) => name.replace(/[<>]/g, '').trim().slice(0, 150) || 'Raag'
/** How many songs went in, or undefined when YouTube Music did not do it. */
export function additions(r: Any, asked: number): number | undefined {
  if (!/SUCCEEDED/.test(r?.status ?? '')) return undefined
  return Array.isArray(r.playlistEditResults) ? r.playlistEditResults.filter((x: Any) => x.playlistEditVideoAddedResultData).length : asked
}

export function moreTracks(r: Any): { tracks: Track[]; next?: string } {
  const p = part(r)
  return { tracks: songs(p.items), next: p.next }
}

export function watch(r: Any): { queue: Track[]; lyricsId?: string } {
  const tabs = r.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs ?? []
  const panel = tabs[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer
  return {
    queue: (panel?.contents ?? []).map(queueItem).filter(present),
    lyricsId: tabs.map((t: Any) => t.tabRenderer?.endpoint?.browseEndpoint?.browseId).find((b: string) => b?.startsWith('MPLY')),
  }
}

export function lyrics(r: Any): { text: string; source: string } | null {
  const d = r.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer
  const body = text(d?.description)
  return body ? { text: body.replace(/\r\n/g, '\n'), source: text(d?.footer) } : null
}
