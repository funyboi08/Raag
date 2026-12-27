import type { Track } from './types'

type Song = Pick<Track, 'title' | 'artist' | 'duration'>

/** Only Latin combining marks are stripped: Devanagari vowel signs are marks too, and they carry meaning. */
export function normalise(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\((?:feat|ft|with|from)\b[^)]*\)|\[(?:feat|ft|with|from)\b[^\]]*\]/g, ' ')
    .replace(/\b(?:feat|ft)\.? .*$/g, ' ')
    .replace(/[-–(\[]\s*(?:\d{4}\s*)?(?:remaster(?:ed)?|official|lyric(?:al|s)?|audio|video|full song|original mix|from)\b.*$/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
}

const words = (s: string) => new Set(normalise(s).split(' ').filter(Boolean))

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  return (2 * shared) / (a.size + b.size)
}

/** Different recordings of the same song: only fine when both sides say so. */
export const VARIANTS = ['live', 'remix', 'karaoke', 'instrumental', 'cover', 'acoustic', 'slowed', 'reverb', 'lofi', 'unplugged', 'reprise', 'sped', 'mashup', '8d']

function variantPenalty(a: string, b: string): number {
  const x = new Set(a.toLowerCase().split(/[^\p{L}\p{N}]+/u)), y = new Set(b.toLowerCase().split(/[^\p{L}\p{N}]+/u))
  return VARIANTS.reduce((p, v) => p + (x.has(v) !== y.has(v) ? 0.22 : 0), 0)
}

/** 0 (unrelated) to 1 (the same recording). */
export function score(want: Song, got: Song): number {
  const title = overlap(words(want.title), words(got.title))
  if (title < 0.34) return 0
  const a = words(want.artist), b = words(got.artist)
  // Services list a different subset of a song's artists, so containment counts, not equality.
  let shared = 0
  for (const w of a) if (b.has(w)) shared++
  const artist = a.size && b.size ? shared / Math.min(a.size, b.size) : 0.5
  let time = 0.5
  if (want.duration && got.duration) {
    const off = Math.abs(want.duration - got.duration)
    time = off <= 3 ? 1 : off <= 8 ? 0.8 : off <= 20 ? 0.4 : 0
  }
  return Math.max(0, 0.5 * title + 0.35 * artist + 0.15 * time - variantPenalty(want.title, got.title))
}

export const GOOD_MATCH = 0.62

/** The very same recording, saved on this device. Playing the wrong one would be worse than streaming, so all of it has to fit. */
export function savedCopy<T extends Song>(want: Song, saved: T[]): T | undefined {
  if (!want.artist) return
  // Songs on YouTube Music's home page come without a length. Above 0.9 only the exact title and artist get through.
  return bestMatch(want, saved.filter(s => s.artist && (!want.duration || (s.duration && Math.abs(s.duration - want.duration) <= 4))), 0.9)
}

export function bestMatch<T extends Song>(want: Song, options: T[], least = GOOD_MATCH): T | undefined {
  let best: T | undefined, top = least
  for (const o of options) {
    const s = score(want, o)
    if (s > top) { top = s; best = o }
  }
  return best
}
