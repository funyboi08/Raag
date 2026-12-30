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

/** Rows that were taken out from here. YouTube Music can go on listing them for a moment. */
const out = new Set<string>()
export const stillThere = (tracks: Track[]): Track[] => (out.size ? tracks.filter(t => !t.spot || !out.has(t.spot)) : tracks)
/** Takes one song out of a playlist that this account made on YouTube Music. */
export async function takeOffYouTube(playlist: string, track: Track): Promise<void> {
  await ytm('takeOut', { playlist, videoId: track.videoId, spot: track.spot })
  out.add(track.spot!)
}

const COPIES = 'raag.copies'
const read = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(COPIES) ?? '{}') } catch { return {} } }
/** Which playlist on YouTube Music was made from which one here. Losing this only means that a new one is made. */
export const copies = {
  of: (id?: string): string | undefined => (id ? read()[id] : undefined),
  keep(id: string | undefined, there: string) { if (id) try { localStorage.setItem(COPIES, JSON.stringify({ ...read(), [id]: there })) } catch { /* Storage is off. */ } },
}

/**
 * Puts a whole list in YouTube Music, where its own app can download it: in a new private playlist, or in the one made for it
 * before. `made` gets its name as soon as it is there, and `told` how many songs were sent.
 */
export async function putOnYouTube(name: string, tracks: Track[], there: string | undefined, made: (id: string) => void, told: (n: number) => void): Promise<string> {
  const ids = idsOf(tracks)
  let id = there, sent = 0, refused = 0
  // One song that is gone there would hold up the ones around it, so a part that fails is tried again in halves.
  const put = async (part: string[]): Promise<void> => {
    try { await ytm('add', { playlist: id, videoIds: part }) } catch (e) {
      if (part.length === 1) { if (++refused > 5) throw e; return }
      const half = part.length >> 1
      await put(part.slice(0, half))
      await put(part.slice(half))
    }
  }
  if (id) try { await ytm('add', { playlist: id, videoIds: ids.slice(0, PART) }); told(sent = Math.min(PART, ids.length)) } catch { id = undefined }      // It was deleted there.
  if (!id) { made(id = await ytm<string>('make', { name })) }
  for (; sent < ids.length; told(sent = Math.min(sent + PART, ids.length))) await put(ids.slice(sent, sent + PART))
  return id
}
