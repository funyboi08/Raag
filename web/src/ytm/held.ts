import type { Track } from '../lib/types'

/*
 * The songs that YouTube Music's own Download has put in its page, for accounts with Premium. YouTube keeps them itself, protected,
 * inside Raag, and says until when each one may be played. Raag only reads that list, and never the sound.
 */
type Any = any
export interface Held { track: Track; state: 'here' | 'coming' | 'gone' }

/** YouTube names what belongs to a song by the song's id, packed in a short code. */
export const idOf = (key: string): string => { try { const t = atob(decodeURIComponent(key)); return t.slice(2, 2 + t.charCodeAt(1)) } catch { return '' } }
const byId = (kind: Any): Map<string, Any> => new Map(Object.entries(kind ?? {}).map(([k, v]) => [idOf(k), v]))

/** May this song be played without internet right now? YouTube decides that, and gives each song a last day. */
const allowed = (policy: Any, now: number) => policy?.action === 'OFFLINE_VIDEO_POLICY_ACTION_OK' && Number(policy.expirationTimestamp) * 1000 > now

export function held(e: Any, now: number): Held[] {
  const states = byId(e?.downloadStatusEntity), policies = byId(e?.offlineVideoPolicy), out: Held[] = []
  for (const t of Object.values(e?.musicTrack ?? {}) as Any[]) {
    const state: string = states.get(t.videoId)?.downloadState ?? ''
    if (!t.videoId || !state || state === 'DOWNLOAD_STATE_UNKNOWN' || state === 'DOWNLOAD_STATE_USER_DELETED') continue
    const track: Track = { id: 'yt:' + t.videoId, videoId: t.videoId, title: t.title ?? '', artist: t.artistNames ?? '', album: t.albumTitle || undefined, duration: Math.round(Number(t.lengthMs) / 1000) || undefined, art: t.thumbnailDetails?.thumbnails?.at(-1)?.url }
    out.push({ track, state: state === 'DOWNLOAD_STATE_COMPLETE' ? (allowed(policies.get(t.videoId), now) ? 'here' : 'gone') : /PROGRESS|PENDING|PAUSED|WAITING/.test(state) ? 'coming' : 'gone' })
  }
  return out
}

/** What YouTube's page itself hands to its player for a song it has downloaded. Nothing when it may not play. */
export function answerFor(e: Any, id: string, now: number): Any {
  const find = (kind: string) => Object.entries(e?.[kind] ?? {}).find(([k]) => idOf(k) === id)?.[1] as Any
  const move = find('transfer')
  if (move?.transferState !== 'TRANSFER_STATE_COMPLETE' || !allowed(find('offlineVideoPolicy'), now)) return undefined
  try { return { ...JSON.parse(find('playbackData').playerResponseJson), cotn: move.cotn } } catch { return undefined }
}

/** The Download entry that YouTube Music puts in this song's menu. It is only there when this account may download the song. */
export function offered(r: Any, id: string): Any {
  let found: Any
  const look = (o: Any): void => {
    if (found || !o || typeof o !== 'object') return
    const to = o.menuServiceItemDownloadRenderer?.serviceEndpoint
    if (to?.offlineVideoEndpoint?.videoId === id) { found = to; return }
    Object.values(o).forEach(look)
  }
  look(r)
  return found
}
