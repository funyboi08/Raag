import { hash, parseClock } from './text'
import type { ImportedList, Service, Track } from './types'

export function importedTrack(from: Service, t: { title: string; artist?: string; album?: string; duration?: number; art?: string }): Track {
  const title = t.title.trim(), artist = (t.artist ?? '').replace(/\u00a0/g, ' ').trim()
  return {
    id: 'imp:' + hash(`${title}|${artist}|${t.album ?? ''}`.toLowerCase()),
    title, artist, from,
    ...(t.album ? { album: t.album.trim() } : {}),
    ...(t.duration ? { duration: Math.round(t.duration) } : {}),
    ...(t.art ? { art: t.art } : {}),
  }
}

export type LinkTarget =
  | { service: 'ytmusic'; browseId: string }
  | { service: 'spotify'; url: string; kind: string }
  | { service: 'apple'; url: string }
  | { service: 'amazon'; url: string }

const hostIs = (host: string, base: string) => host === base || host.endsWith('.' + base)

/** Works out which service a pasted link belongs to. Returns undefined for anything that is not a playlist or album. */
export function readLink(text: string): LinkTarget | undefined {
  const uri = /^spotify:(playlist|album):([A-Za-z0-9]+)$/.exec(text.trim())
  if (uri) return { service: 'spotify', kind: uri[1], url: `https://open.spotify.com/embed/${uri[1]}/${uri[2]}` }
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : 'https://' + text.trim()) } catch { return undefined }
  const host = u.hostname.toLowerCase()
  if (hostIs(host, 'youtube.com') || host === 'youtu.be') {
    const list = u.searchParams.get('list')
    if (list) return { service: 'ytmusic', browseId: 'VL' + list }
    const browse = /^\/browse\/((?:MPRE|VL)[\w-]+)$/.exec(u.pathname)
    return browse ? { service: 'ytmusic', browseId: browse[1] } : undefined
  }
  if (host === 'open.spotify.com') {
    const m = /\/(playlist|album)\/([A-Za-z0-9]+)/.exec(u.pathname)
    return m ? { service: 'spotify', kind: m[1], url: `https://open.spotify.com/embed/${m[1]}/${m[2]}` } : undefined
  }
  if (host === 'music.apple.com') return /\/(playlist|album)\//.test(u.pathname) ? { service: 'apple', url: `https://music.apple.com${u.pathname}` } : undefined
  if (/^music\.amazon\.[a-z.]{2,6}$/.test(host)) return { service: 'amazon', url: u.href }
  return undefined
}

function scriptJson(html: string, id: string): any {
  const m = new RegExp(`<script[^>]*\\bid="?${id}"?[^>]*>([\\s\\S]*?)</script>`).exec(html)
  if (!m) return undefined
  try { return JSON.parse(m[1]) } catch { return undefined }
}

/** The public embed page lists at most the first 100 songs. */
export function parseSpotifyEmbed(html: string, sourceUrl: string): ImportedList | undefined {
  const entity = scriptJson(html, '__NEXT_DATA__')?.props?.pageProps?.state?.data?.entity
  if (!Array.isArray(entity?.trackList)) return undefined
  const covers: { url: string; maxWidth?: number }[] = entity.visualIdentity?.image ?? entity.coverArt?.sources ?? []
  const cover = [...covers].sort((a, b) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0))[0]?.url
  const tracks = entity.trackList
    .filter((t: any) => t?.title && (t.entityType ?? 'track') === 'track')
    .map((t: any) => importedTrack('spotify', {
      title: t.title, artist: t.subtitle, duration: t.duration ? t.duration / 1000 : undefined,
      album: entity.type === 'album' ? entity.name : undefined,
      art: entity.type === 'album' ? cover : undefined,
    }))
  return { name: entity.name ?? entity.title ?? 'Spotify playlist', from: 'spotify', art: cover, sourceUrl, tracks, partial: entity.trackList.length >= 100 }
}

export function parseApplePage(html: string, sourceUrl: string): ImportedList | undefined {
  const data = scriptJson(html, 'serialized-server-data')
  const page = (Array.isArray(data) ? data : data?.data)?.[0]?.data
  if (!Array.isArray(page?.sections)) return undefined
  const art = (a: any, px: number) => a?.dictionary?.url?.replace('{w}', px).replace('{h}', px).replace('{f}', 'jpg')
  const head = page.sections.find((s: any) => s.itemKind === 'containerDetailHeaderLockup')?.items?.[0]
  const rows: any[] = page.sections.filter((s: any) => s.itemKind === 'trackLockup').flatMap((s: any) => s.items ?? [])
  const headArtist = head?.subtitleLinks?.map((l: any) => l.title).join(', ')
  const tracks = rows.filter(r => r.title).map(r => importedTrack('apple', {
    title: r.title,
    artist: r.subtitleLinks?.length ? r.subtitleLinks.map((l: any) => l.title).join(', ') : r.artistName ?? headArtist,
    album: r.tertiaryLinks?.[0]?.title,
    duration: r.duration ? r.duration / 1000 : undefined,
    art: art(r.artwork, 300),
  }))
  return { name: head?.title ?? 'Apple Music playlist', from: 'apple', art: art(head?.artwork, 600), sourceUrl, tracks, partial: tracks.length >= 300 }
}

function csvRows(text: string): string[][] {
  const first = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'))
  const sep = [',', ';', '\t'].map(c => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && !cell) quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some(Boolean)) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some(Boolean)) rows.push(row)
  return rows
}

const COLUMNS = {
  title: /^(track ?name|song ?name|title|song|track|name)$/i,
  artist: /^(artist ?name(\(s\)|s)?|artists?|performer|creator)$/i,
  album: /^(album ?(name|title)?)$/i,
  duration: /^((track )?duration( ?\(?ms\)?)?|length|time)$/i,
}

function seconds(value: string | undefined, header: string): number | undefined {
  if (!value) return undefined
  const clock = parseClock(value)
  if (clock) return clock
  const n = Number(value)
  if (!n) return undefined
  return /ms/i.test(header) || n > 5000 ? n / 1000 : n
}

/** Reads CSV, TSV, M3U and plain "Artist - Title" lists, so exports from any service work. */
export function parseListFile(name: string, raw: string): ImportedList {
  const text = raw.replace(/^\ufeff/, '')
  const listName = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim() || 'Imported playlist'
  const done = (tracks: Track[]): ImportedList => ({ name: listName, from: 'file', tracks: tracks.filter(t => t.title) })

  if (/^#EXTM3U/m.test(text) || /\.m3u8?$/i.test(name)) {
    const tracks: Track[] = []
    for (const m of text.matchAll(/^#EXTINF:\s*(-?\d+)[^,]*,(.*)$/gm)) {
      const [artist, ...rest] = m[2].split(' - ')
      tracks.push(importedTrack('file', {
        title: rest.length ? rest.join(' - ') : artist, artist: rest.length ? artist : '',
        duration: Number(m[1]) > 0 ? Number(m[1]) : undefined,
      }))
    }
    return done(tracks)
  }

  const rows = csvRows(text)
  const head = rows[0]?.map(h => h.trim()) ?? []
  const at = (re: RegExp) => head.findIndex(h => re.test(h))
  const title = at(COLUMNS.title)
  if (title >= 0 && head.length > 1) {
    const artist = at(COLUMNS.artist), album = at(COLUMNS.album), time = at(COLUMNS.duration)
    return done(rows.slice(1).map(r => importedTrack('file', {
      title: r[title] ?? '', artist: r[artist]?.replace(/;\s*|,(?=\S)/g, ', '), album: r[album],
      duration: time >= 0 ? seconds(r[time], head[time]) : undefined,
    })))
  }

  return done(text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(line => {
    const bare = line.replace(/^\d+[.)]\s+/, '')
    const [artist, ...rest] = bare.split(/\s+[-–—]\s+/)
    return importedTrack('file', rest.length ? { title: rest.join(' - '), artist } : { title: bare })
  }))
}
