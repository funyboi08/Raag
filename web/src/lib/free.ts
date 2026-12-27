/* Music that needs no account and may play in the background: Audius, the Internet Archive and public radio.
   Songs keep a short name such as `audius:YZv07` instead of an address, so a playlist or another device can never make Raag open some other site. */
import type { Card, Collection, Shelf, Track } from './types'

export interface Station { key: string; name: string; what: string; from: string; url: string }
const AIR = 'https://d3r9rhourdc02u.cloudfront.net/assets/radio/', WAVES = 'https://radio.wavespb.com/live/', AKASHVANI = 'All India Radio'
const wave = (id: string) => `${WAVES}${id}/${id}.m3u8`
/** The addresses are the ones on akashvani.gov.in/radio/live.php and radioparadise.com. */
export const STATIONS: Station[] = [
  { key: 'vividh-bharati', name: 'Vividh Bharati', what: 'Hindi film songs', from: AKASHVANI, url: wave('146ed6ec6dea5a24') },
  { key: 'raagam', name: 'Raagam', what: 'Classical, day and night', from: AKASHVANI, url: AIR + 'airbang04/air036_Auto.m3u8' },
  { key: 'gold-delhi', name: 'FM Gold Delhi', what: 'Old film songs and news', from: AKASHVANI, url: AIR + 'airdelhi03/air003_Auto.m3u8' },
  { key: 'gold-mumbai', name: 'FM Gold Mumbai', what: 'Old film songs', from: AKASHVANI, url: AIR + 'airmum01/air049_Auto.m3u8' },
  { key: 'rainbow-delhi', name: 'FM Rainbow Delhi', what: 'New songs and talk', from: AKASHVANI, url: AIR + 'airdelhi02/air002_Auto.m3u8' },
  { key: 'rainbow-mumbai', name: 'FM Rainbow Mumbai', what: 'New songs and talk', from: AKASHVANI, url: AIR + 'airmum02/air050_Auto.m3u8' },
  { key: 'gold-kolkata', name: 'FM Gold Kolkata', what: 'Bengali and Hindi', from: AKASHVANI, url: AIR + 'airkol06/air070_Auto.m3u8' },
  { key: 'rainbow-kolkata', name: 'FM Rainbow Kolkata', what: 'Bengali and Hindi', from: AKASHVANI, url: AIR + 'airkol05/air069_Auto.m3u8' },
  { key: 'gold-chennai', name: 'FM Gold Chennai', what: 'Tamil', from: AKASHVANI, url: wave('84ad819b3f45dc08') },
  { key: 'rainbow-chennai', name: 'FM Rainbow Chennai', what: 'Tamil', from: AKASHVANI, url: wave('b20ff2fc0bb34b3d') },
  { key: 'radio-paradise', name: 'Radio Paradise', what: 'Rock, world and more, no ads', from: 'Listener-supported radio', url: 'https://stream.radioparadise.com/mp3-128' },
]
export const stationTracks: Track[] = STATIONS.map(s => ({ id: 'radio:' + s.key, free: 'radio:' + s.key, title: s.name, artist: s.what, album: s.from }))

const SHAPE = /^(?:audius:[A-Za-z0-9]{3,20}|radio:[a-z-]{3,30}|archive:[A-Za-z0-9][A-Za-z0-9._-]{1,120}\/(?!.*\.\.\/).{1,300}\.mp3)$/
export const isFree = (v: unknown): v is string => typeof v === 'string' && SHAPE.test(v)
export const isLive = (t?: Track) => !!t?.free?.startsWith('radio:')

/** Where a free song plays from. */
export function freeUrl(free: string): string | undefined {
  if (!isFree(free)) return undefined
  const [kind, rest] = [free.slice(0, free.indexOf(':')), free.slice(free.indexOf(':') + 1)]
  if (kind === 'audius') return `https://api.audius.co/v1/tracks/${rest}/stream`
  if (kind === 'radio') return STATIONS.find(s => s.key === rest)?.url
  return 'https://archive.org/download/' + rest.split('/').map(encodeURIComponent).join('/')
}

/** Who a song plays from, in full and as it fits next to the artist. */
export function sourceOf(t: Track): { name: string; short: string } {
  if (t.localId) return { name: 'this device', short: 'Device' }
  if (t.free?.startsWith('audius:')) return { name: 'Audius', short: 'Audius' }
  if (t.free?.startsWith('archive:')) return { name: 'Internet Archive', short: 'Archive' }
  if (t.free) return { name: t.album ?? 'Live radio', short: 'Radio' }
  return { name: 'YouTube Music', short: 'YouTube' }
}

async function read<T>(url: string): Promise<T> {
  const site = new URL(url).hostname.includes('audius') ? 'Audius' : 'The Internet Archive'
  let r: Response
  try { r = await fetch(url, { signal: AbortSignal.timeout(15_000), credentials: 'omit', referrerPolicy: 'no-referrer' }) } catch { throw new Error(`${site} did not answer. Check your connection and try again.`) }
  if (!r.ok) throw new Error(`${site} is not available right now. Try again in a moment.`)
  return r.json() as Promise<T>
}
const song = (t: Track): Card => ({ kind: 'song', id: t.id, title: t.title, subtitle: t.artist, art: t.art, track: t })
const text = (v: unknown): string => (Array.isArray(v) ? v.map(String).join(', ') : typeof v === 'string' ? v : '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

/* ---- Audius: artists who put their own songs up for everyone ---- */

const AUDIUS = 'https://api.audius.co/v1/tracks/'
export function audiusTracks(list: any): Track[] {
  return (Array.isArray(list) ? list : []).flatMap((t: any) => {
    if (!t?.id) return []
    const free = 'audius:' + t.id
    // Leave out what has to be bought or unlocked, and mixes that run for an hour.
    if (!isFree(free) || !t.title || t.is_streamable === false || t.is_stream_gated || t.is_delete || t.access?.stream === false || t.duration < 30 || t.duration > 1200) return []
    const art = t.artwork?.['480x480']
    return [{ id: free, free, title: text(t.title), artist: text(t.user?.name), album: 'Audius', duration: Number(t.duration) || undefined, art: typeof art === 'string' && art.startsWith('https://') ? art : undefined, ...((t.genre || t.mood) && { kind: `${text(t.genre)}|${text(t.mood)}` }) }]
  })
}
export const audiusSearch = async (query: string) => audiusTracks((await read<any>(`${AUDIUS}search?query=${encodeURIComponent(query)}&limit=30`)).data)
export const audiusPopular = async (genre?: string) => audiusTracks((await read<any>(`${AUDIUS}trending?time=${genre ? 'month' : 'week'}&limit=40${genre ? '&genre=' + encodeURIComponent(genre) : ''}`)).data)

/** Songs to go on with after this one: popular ones of the same kind. */
export async function moreLike(t: Track): Promise<Track[]> {
  if (!t.free?.startsWith('audius:')) return []
  const { data } = await read<any>(AUDIUS + t.free.slice(7))
  const list = await audiusPopular(text((Array.isArray(data) ? data[0] : data)?.genre) || undefined)
  return list.filter(x => x.id !== t.id)
}

/* ---- Internet Archive: recordings whose licence lets anyone share them ---- */

const SHARED = 'mediatype:audio AND licenseurl:*creativecommons* AND NOT licenseurl:*publicdomain*'
const words = (q: string) => q.replace(/[^\p{L}\p{N}\p{M} ]+/gu, ' ').trim()
/** The short name of a licence, such as "CC BY-NC 4.0". */
export function licence(url: unknown): string {
  const m = /creativecommons\.org\/licenses\/([a-z-]+)\/([\d.]+)/.exec(text(url))
  return m ? `CC ${m[1].toUpperCase()} ${m[2]}` : ''
}
/** `covers` is for collections that have real ones. Elsewhere the Archive often draws a picture of the sound instead. */
export async function archiveFind(query: string, rows = 18, covers = false): Promise<Card[]> {
  const q = new URLSearchParams([['q', query], ['rows', String(rows)], ['output', 'json'], ['sort[]', 'downloads desc'], ...['identifier', 'title', 'creator'].map(f => ['fl[]', f])])
  const { response } = await read<any>('https://archive.org/advancedsearch.php?' + q)
  const seen = new Set<string>()
  return ((response?.docs ?? []) as any[]).flatMap(d => {
    const title = text(d.title), key = title.toLowerCase()
    if (!title || seen.has(key) || !/^[A-Za-z0-9][\w.-]*$/.test(d.identifier)) return []
    seen.add(key)
    return [{ kind: 'album' as const, id: 'free:' + d.identifier, title: title.replace(/^(?:a collection of )?bandishes in (?=\S)/i, ''), subtitle: text(d.creator) || 'Internet Archive', art: covers ? `https://archive.org/services/img/${d.identifier}` : undefined }]
  })
}
export const archiveSearch = (query: string) => { const q = words(query); return q ? archiveFind(`(title:(${q}) OR creator:(${q})) AND ${SHARED}`) : Promise.resolve([]) }
export const raagRecordings = (names: string[]) => archiveFind(`title:(${names.map(n => `"${n}"`).join(' OR ')}) AND title:(raga OR ragas OR raag OR raags) AND ${SHARED}`, 24)
export const oldMasters = () => archiveFind(`title:(khayal OR recital OR bandishes) AND creator:(pandit OR ustad OR vidushi) AND ${SHARED}`)
export const smallLabels = () => archiveFind(`collection:netlabels AND ${SHARED}`, 18, true)
/** Concerts by bands who allow it. Ones that may only be heard on the Archive's own site stay there. */
export const concerts = () => archiveFind('collection:etree AND avg_rating:[4 TO 5] AND NOT collection:stream_only', 18, true)

const seconds = (v: unknown) => { const n = String(v ?? '').split(':').reduce((sum, part) => sum * 60 + Number(part), 0); return Number.isFinite(n) && n > 0 ? n : undefined }
/** One recording as a page. Each song is listed once, however many kinds of file it comes in. */
export function archivePage(id: string, d: any): Collection {
  const m = d?.metadata ?? {}, artist = text(m.creator), title = text(m.title) || id
  // Pictures the Archive made itself only show the shape of the sound.
  const art = (d?.files ?? []).some((f: any) => f.source === 'original' && /^(JPEG|PNG)$/.test(f.format) && !String(f.name).startsWith('__ia_thumb')) ? `https://archive.org/services/img/${id}` : undefined
  const kinds = ['VBR MP3', 'MP3', '320Kbps MP3', '256Kbps MP3', '192Kbps MP3', '128Kbps MP3', '64Kbps MP3']
  const best = new Map<string, any>()
  for (const f of (d?.files ?? []) as any[]) {
    if (!kinds.includes(f.format) || f.private === 'true' || !isFree(`archive:${id}/${f.name}`)) continue
    const name = String(f.name).replace(/(_vbr|_64kb|_128kb)?\.mp3$/i, ''), had = best.get(name)
    if (!had || kinds.indexOf(f.format) < kinds.indexOf(had.format)) best.set(name, f)
  }
  const tracks = [...best].map(([name, f]): Track => {
    const free = `archive:${id}/${f.name}`
    return { id: free, free, title: text(f.title) || name.split('/').pop()!.replace(/_/g, ' '), artist: text(f.artist) || text(f.creator) || artist || 'Internet Archive', album: title, albumId: 'free:' + id, duration: seconds(f.length), art }
  })
  const by = licence(m.licenseurl)
  return { id: 'free:' + id, kind: 'album', title, subtitle: artist || 'Internet Archive', detail: 'Free', description: `From the Internet Archive${by ? `, shared under the ${by} licence` : ''}.`, art, tracks, shelves: [] }
}
export async function archiveItem(id: string): Promise<Collection> {
  const page = archivePage(id, await read<any>('https://archive.org/metadata/' + encodeURIComponent(id)))
  if (!page.tracks.length) throw new Error('This recording has no songs that can be played.')
  return page
}

/** Free songs and recordings for some words. One source failing does not hide the other. */
export async function freeSearch(query: string): Promise<Shelf[]> {
  const q = words(query).toLowerCase(), radio = stationTracks.filter(t => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q))
  const [songs, albums] = await Promise.allSettled([audiusSearch(query), archiveSearch(query)])
  if (songs.status === 'rejected' && albums.status === 'rejected') throw songs.reason
  const out: Shelf[] = []
  if (radio.length) out.push({ title: 'Live radio', layout: 'songs', items: radio.map(song) })
  if (songs.status === 'fulfilled' && songs.value.length) out.push({ title: 'Songs on Audius', layout: 'songs', items: songs.value.map(song) })
  if (albums.status === 'fulfilled' && albums.value.length) out.push({ title: 'Recordings on the Internet Archive', layout: 'songs', items: albums.value })
  return out
}
export const songShelf = (title: string, tracks: Track[]): Shelf => ({ title, layout: 'songs', items: tracks.map(song) })
