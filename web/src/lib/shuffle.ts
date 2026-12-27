import type { Track } from './types'

/** The first name in an artist line, so “Arijit Singh & Shreya Ghoshal” counts as Arijit Singh. */
export const leadArtist = (t: Pick<Track, 'artist'>) => t.artist.split(/,|&|·| x | feat\.? | ft\.? /i)[0].trim().toLowerCase()

/**
 * Shuffles songs. Two by one artist only follow each other when the list leaves no other way.
 * `last` is the song that plays before these. It does not come first again, unless there is nothing else.
 */
export function mix(list: Track[], last?: Track, random: () => number = Math.random): Track[] {
  const groups = new Map<string, Track[]>()
  for (const [i, t] of list.entries()) { const who = leadArtist(t) || '?' + i, g = groups.get(who); if (g) g.push(t); else groups.set(who, [t]) }
  const out: Track[] = []
  let before = last && leadArtist(last)
  for (let left = list.length; left > 0; left--) {
    let who: string | undefined, most = left >> 1
    for (const [name, g] of groups) if (g.length > most && (name !== before || groups.size === 1)) { who = name; most = g.length }      // It has to start now to fit.
    if (who === undefined) {
      const same = before === undefined ? 0 : groups.get(before)?.length ?? 0
      let n = Math.floor(random() * (left - same || left))
      for (const [name, g] of groups) { if (name === before && left > same) continue; if (n < g.length) { who = name; break } n -= g.length }
    }
    const g = groups.get(who!)!
    let i = Math.floor(random() * g.length)
    if (!out.length && g[i] === last && g.length > 1) i = (i + 1) % g.length
    out.push(...g.splice(i, 1))
    if (!g.length) groups.delete(who!)
    before = who
  }
  return out
}
