import { ytm } from '../lib/bridge'
import type { Track } from '../lib/types'

const PART = 50
/** What YouTube Music knows, each song once. Free music and your own files are not there. */
const idsOf = (tracks: Track[]) => [...new Set(tracks.map(t => t.videoId).filter((v): v is string => !!v))]

/** Puts songs in a playlist that this account made on YouTube Music, and says how many were not there yet. */
export async function addOnYouTube(playlist: string, tracks: Track[]): Promise<number> {
  const ids = idsOf(tracks)
  let added = 0
  for (let i = 0; i < ids.length; i += PART) added += await ytm<number>('add', { playlist, videoIds: ids.slice(i, i + PART) })
  return added
}
