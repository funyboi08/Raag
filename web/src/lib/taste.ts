/* Picks the next song from what was really heard on this device. Only plain functions: what goes in decides what comes out. */
import { normalise, VARIANTS } from './match'
import { leadArtist } from './shuffle'
import type { Track } from './types'

/** One song as someone heard it. */
export interface Heard {
  id: string
  title: string
  artist: string
  album?: string
  /** How long the song is, in seconds. */
  of?: number
  art?: string
  kind?: string
  /** Seconds that were really heard, without ads. */
  s: number
  /** `less` is the song menu's Less like this. */
  end: 'done' | 'skip' | 'left' | 'less'
  by: 'me' | 'auto'
  /** The song that led Raag to this one. */
  via?: string
  at: number
}
/** A song that could come next, and the songs it was found through. */
export interface Option { track: Track; through: Track[]; /** Its place in the list it came from. */ rank?: number }
export interface Pick { track: Track; why: string }
export interface Context {
  /** Oldest first. */
  heard: Heard[]
  liked: Track[]
  now: number
  /** The song that plays now. */
  playing?: { track: Track; by: 'me' | 'auto' }
  /** The songs right before the first pick, the nearest last. */
  before?: Track[]
  /** How many songs Raag has already picked in this queue, so new ones keep coming evenly. */
  turn?: number
  random?: () => number
}

export const KEEP = 5000
const HOUR = 3_600_000, DAY = 24 * HOUR
interface Song { title: string; artist: string; album?: string; kind?: string }

/** The same for every upload and version of the title of one song. */
export const same = (t: { title: string; artist: string }) => `${normalise(t.title)}|${leadArtist(t)}`

/* ---- What a song is like, as far as its name tells ---- */

const MOODS: [string, RegExp][] = [
  ['party', /\b(party|dance|dancefloor|disco|dj|club|edm|house|techno|bhangra|garba|dandiya|nach\w*|naach\w*|thumka|jhoom\w*|daaru|desi beat|banger|rowdy|upbeat|excited|energizing)\b|पार्टी|नाच/],
  ['strong', /\b(workout|gym|power|rock|metal|rap|hip ?hop|trap|drill|warrior|fighter|fiery|aggressive|defiant|gritty|empowering)\b/],
  ['sad', /\b(sad|sadness|dard|judaa?i|bewafa\w*|broken|heartbreak\w*|tanha\w*|alone|lonely|tears?|cry\w*|gham|gam|aansoo?|alvida|bichh?\w*|toota\w*|rona|miss(?:ing)? you|goodbye|yaadein|yaad|hurt|pain|melancholy|brooding|yearning)\b|दर्द|जुदाई|तन्हा|बेवफ़?ा/],
  ['calm', /\b(lo-?fi|chill|calm|sleep|relax\w*|peace\w*|sukoon|acoustic|unplugged|piano|ambient|meditation|slowed|soft|lullaby|rain|easygoing|serene)\b|सुकून/],
  ['devotional', /\b(bhajan|aarti|mantra|chalisa|kirtan|shiv|shiva|krishna|hanuman|ganesh\w*|allah|maula|qawwali|gurbani|shabad|worship|gospel|hymn)\b|भजन|आरती/],
  ['love', /\b(love|lover|pyaa?r|ishq\w*|mohabbat|romantic|romance|sanam|jaaneman|humsafar|sajna\w*|sajni|kiss|tender|sensual|sentimental)\b|प्यार|इश्क़?|मोहब्बत/],
]
const SCRIPTS: [string, RegExp][] = [['hi', /\p{Script=Devanagari}/u], ['ta', /\p{Script=Tamil}/u], ['te', /\p{Script=Telugu}/u], ['bn', /\p{Script=Bengali}/u], ['pa', /\p{Script=Gurmukhi}/u], ['ml', /\p{Script=Malayalam}/u], ['kn', /\p{Script=Kannada}/u], ['gu', /\p{Script=Gujarati}/u], ['ur', /\p{Script=Arabic}/u], ['ko', /\p{Script=Hangul}/u], ['ja', /\p{Script=Hiragana}|\p{Script=Katakana}/u], ['ru', /\p{Script=Cyrillic}/u]]
const PUNJABI = /\b(ni|jatt\w*|gabru|sohn\w*|kudi\w*|munda\w*|tenu|mainu|nakhra\w*|yaaran|chann|vich|naal|punjabi)\b/
const HINDI = /\b(hai|hain|ho|tum|tu|tera|tere|teri|mera|mere|meri|mujhe|tujhe|dil|ka|ki|ke|ko|se|na|kya|kyun|hum|main|mein|woh|yeh|aaj|kal|zindagi|jaan|jaana|raat|baat|naam|bollywood|hindi|chahat|chahun|kabhi|agar|bin|bina)\b/
const ENGLISH = /\b(the|you|your|my|me|i|we|and|of|to|in|on|is|it|with|for|all|like|this|that|dont|im|be|love|night|baby)\b/
function language(words: string, raw: string): string {
  for (const [name, script] of SCRIPTS) if (script.test(raw)) return name
  return PUNJABI.test(words) ? 'pa' : HINDI.test(words) ? 'hi' : ENGLISH.test(words) ? 'en' : ''
}

/** What to look at in a song. Each name starts with its sort: artist, mood, language, genre, album or song. */
const known = new WeakMap<object, string[]>()
export function traits(t: Song & { via?: string }): string[] {
  let list = known.get(t)
  if (list) return list
  const raw = `${t.title} ${t.album ?? ''} ${t.kind ?? ''}`, words = raw.toLowerCase().replace(/['’]/g, ''), mood = MOODS.find(([, m]) => m.test(words)), tongue = language(t.title.toLowerCase().replace(/['’]/g, ''), t.title)
  const artists = t.artist.split(/,|&|·| x | feat\.? | ft\.? /i).map(a => a.trim().toLowerCase()).filter(Boolean).slice(0, 4)
  list = artists.map(a => 'a:' + a)
  if (mood) list.push('m:' + mood[0])
  if (tongue) list.push('l:' + tongue)
  const genre = t.kind?.split('|')[0].trim().toLowerCase()
  if (genre) list.push('g:' + genre)
  if (t.album && t.album !== 'Audius') list.push('b:' + normalise(t.album))
  list.push('s:' + same(t))
  if (t.via) list.push('s:' + t.via)
  known.set(t, list)
  return list
}

const singers = (t: Track) => traits(t).filter(x => x[0] === 'a')

/** Other recordings: live, remix, slowed and the like. */
const ODD = VARIANTS.filter(v => v !== 'live' && v !== 'cover')
const oddity = new Map<string, string>()
export function variant(title: string): string {
  let found = oddity.get(title)
  if (found === undefined) {
    const all = title.toLowerCase(), words = all.split(/[^\p{L}\p{N}]+/u), after = all.split(/[-–(\[|]/).slice(1).join(' ')
    // “Live” and “cover” can be plain words of a title, so they only count behind a dash or in brackets.
    found = ODD.find(v => words.includes(v)) ?? (/\blo-fi\b/.test(all) ? 'lofi' : /\blive\b/.test(after) ? 'live' : /\bcover\b/.test(after) ? 'cover' : '')
    if (oddity.size > 4000) oddity.clear()
    oddity.set(title, found)
  }
  return found
}

/* ---- What someone thinks of it ---- */

/** From -2, a clear no, to 1, a clear yes. */
export function worth(h: Heard): number {
  if (h.end === 'less') return -2
  const part = h.s / (h.of || 210)
  if (part >= 0.85 || (h.end === 'done' && (h.s >= 30 || part >= 0.5))) return 1
  if (h.s < 30) return h.end === 'skip' ? -1 : 0      // Someone who drags a song to its end did not finish it.
  return Math.min(0.7, part * 0.8)
}
const finished = (h: Heard) => worth(h) >= 0.85

/** Below this Raag knows too little to choose, and goes on as it always did. */
export const enough = (heard: Heard[]) => { let n = 0; for (const h of heard) if (worth(h) > 0.3 && ++n >= 10) return true; return false }

/** The songs of this sitting, the newest first. An hour of silence ends it. */
export function session(heard: Heard[], now: number, most = 10): Heard[] {
  const out: Heard[] = []
  let next = now
  for (let i = heard.length - 1; i >= 0 && out.length < most && next - heard[i].at < HOUR; i--) { out.push(heard[i]); next = heard[i].at }
  return out
}

/** The last song that was finished in this sitting, and the one before it. More songs like those are what to look for. */
export const lastFinished = (heard: Heard[], now: number, most = 2) => session(heard, now).filter(finished).slice(0, most)

type Opinion = Map<string, number>
/** How much each trait is liked, from -1 to 1. `doubt` keeps one or two songs from saying too much, and one artist from filling everything. */
class Tally {
  private sums = new Map<string, [number, number]>()
  add(t: Song, value: number, weight: number) {
    if (!value) return
    for (const trait of traits(t)) { const s = this.sums.get(trait); if (s) { s[0] += value * weight; s[1] += Math.abs(value) * weight } else this.sums.set(trait, [value * weight, Math.abs(value) * weight]) }
  }
  result(doubt: number): Opinion { return new Map([...this.sums].map(([k, [sum, all]]) => [k, sum / (all + doubt)])) }
}

/** Long term. Recent weeks count more, and so does what was played around this time of the day. */
export function taste(heard: Heard[], liked: Track[], now: number): Opinion {
  const tally = new Tally(), hour = new Date(now).getHours()
  for (const h of heard) {
    const away = Math.abs(new Date(h.at).getHours() - hour), near = Math.min(away, 24 - away) <= 3
    tally.add(h, worth(h), (0.2 + 0.8 * 0.5 ** ((now - h.at) / (21 * DAY))) * (h.by === 'me' ? 1.25 : 1) * (near ? 1.25 : 1))
  }
  for (const t of liked) tally.add(t, 1, 0.7)
  return tally.result(2)
}

/** Right now: the last songs of this sitting, the newest most. */
export function mood(sitting: Heard[], playing?: Context['playing']): Opinion {
  const tally = new Tally()
  if (playing) tally.add(playing.track, playing.by === 'me' ? 1 : 0.3, 1)
  sitting.forEach((h, i) => tally.add(h, worth(h), 0.85 ** i))
  return tally.result(0.6)
}

/** After two skips in a row: what those two had in common, unless a song like it was finished in this sitting. */
export function turnedFrom(sitting: Heard[]): Set<string> {
  const [a, b] = sitting
  if (!a || !b || worth(a) >= 0 || worth(b) >= 0) return new Set()
  const other = new Set(traits(b)), fine = new Set(sitting.filter(finished).flatMap(h => traits(h)))
  return new Set(traits(a).filter(t => other.has(t) && !fine.has(t)))
}

const PULL: Record<string, number> = { a: 0.35, m: 0.4, l: 0.2, g: 0.2, b: 0.1, s: 0.4 }
/** How well a song fits an opinion. Of each sort of trait the strongest one counts. */
function fit(list: string[], opinion: Opinion): number {
  const best: Record<string, number> = {}
  for (const t of list) { const v = opinion.get(t), sort = t[0]; if (v && Math.abs(v) > Math.abs(best[sort] ?? 0)) best[sort] = v }
  let sum = 0
  for (const sort in best) sum += PULL[sort] * best[sort]
  return sum
}

/* ---- What comes next ---- */

const plain = (t: { title: string }) => { const name = t.title.split(/[(\[|]/)[0].replace(/[-–\s]+$/, '').trim() || t.title; return name.length > 40 ? name.slice(0, 39).trimEnd() + '…' : name }
/** Three of every ten songs come from an artist who is new here. */
const NEW = new Set([2, 5, 8])
const LONG = 900

/** Puts the songs that could come next in the best order, and says why each is there. What does not belong is left out. */
export function arrange(options: Option[], c: Context, most = 40): Pick[] {
  const { heard, now, random = Math.random, turn = 0 } = c, sitting = session(heard, now)
  const long = taste(heard, c.liked, now), short = mood(sitting, c.playing), away = turnedFrom(sitting)
  const done = new Map(sitting.filter(finished).map(h => [same(h), h])), liked = new Set(c.liked.map(same))
  const lately = new Set<string>(), often = new Map<string, number>(), before = new Set<string>(), artists = new Set<string>(), no = new Set<string>(), odd = new Map<string, number>()
  for (const h of heard) {
    const key = same(h), w = worth(h)
    if (now - h.at < 2 * HOUR) lately.add(key)
    if (now - h.at < 3 * DAY) often.set(key, (often.get(key) ?? 0) + 1)
    if (h.end === 'less') no.add(key)
    if (w > 0.3) { before.add(key); const v = variant(h.title); if (v) odd.set(v, (odd.get(v) ?? 0) + 1) }
    for (const t of traits(h)) if (t[0] === 'a') artists.add(t)
  }
  for (const t of c.liked) for (const x of traits(t)) if (x[0] === 'a') artists.add(x)
  if (c.playing) lately.add(same(c.playing.track))
  const playing = c.playing && variant(c.playing.track.title), longOnes = (c.playing?.track.duration ?? 0) > LONG

  const seen = new Set<string>()
  const pool = options.flatMap(({ track, through, rank = 25 }) => {
    const key = same(track), v = variant(track.title)
    if (seen.has(key) || lately.has(key) || no.has(key)) return []
    if (v && v !== playing && (odd.get(v) ?? 0) < 2) return []
    if ((track.duration ?? 0) > LONG && !longOnes) return []
    seen.add(key)
    const list = [...traits(track), ...through.map(t => 's:' + same(t))], mine = liked.has(key) || before.has(key)
    const fresh = !mine && !list.some(t => artists.has(t))
    const opinion = 0.6 * fit(list, short) + 0.35 * fit(list, long)
    let score = opinion + 0.1 * (1 - Math.min(rank, 50) / 50) + 0.03 * random()
    if (list.some(t => away.has(t))) score -= 1
    if (mine) score -= Math.min(0.3, 0.08 * (often.get(key) ?? 0))
    return [{ track, through, score, mine, fresh, fits: opinion >= 0, who: singers(track) }]
  }).sort((a, b) => b.score - a.score)

  const out: Pick[] = [], who = (c.before ?? []).map(singers), shared = (a: string[] = [], b: string[] = []) => a.filter(x => b.includes(x))
  let mineLast = false
  while (pool.length && out.length < most) {
    const wantNew = NEW.has((turn + out.length) % 10), one = who.at(-1), both = shared(one, who.at(-2)), near = who.slice(-4).flat()
    let best = -1, top = -Infinity
    for (const [i, o] of pool.entries()) {
      if (shared(o.who, both).length) continue
      // Turning away from something comes before everything else, then the right share of new songs.
      const value = o.score + (o.fits && o.fresh === wantNew ? 0.6 : 0) - (shared(o.who, one).length ? 0.15 : shared(o.who, near).length ? 0.08 : 0) - (o.mine && mineLast ? 0.25 : 0)
      if (value > top) { top = value; best = i }
    }
    if (best < 0) break      // Only songs by one artist are left, and two of those have just been.
    const [o] = pool.splice(best, 1)
    who.push(o.who); mineLast = o.mine
    out.push({ track: o.track, why: reason(o) })
  }
  return out

  function reason(o: (typeof pool)[number]): string {
    const from = o.through.find(t => done.has(same(t))), like = from ?? o.through[0]
    if (o.mine) return liked.has(same(o.track)) ? 'From your liked songs' : 'You finished this one before'
    if (o.fresh) return like ? `New for you, like ${plain(like)}` : 'New for you'
    if (from) return `Because you finished ${plain(from)}`
    const artist = traits(o.track).findIndex(t => t[0] === 'a' && (long.get(t) ?? 0) > 0.3)
    if (artist >= 0) return `Because you like ${o.track.artist.split(/,|&|·| x | feat\.? | ft\.? /i).map(a => a.trim()).filter(Boolean)[artist]}`
    return like ? `Like ${plain(like)}` : ''
  }
}
