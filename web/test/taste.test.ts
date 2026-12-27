import { describe, expect, it } from 'vitest'
import { arrange, enough, session, taste, traits, turnedFrom, variant, worth, type Context, type Heard, type Option } from '../src/lib/taste'
import { leadArtist } from '../src/lib/shuffle'
import type { Track } from '../src/lib/types'

const NOW = new Date(2026, 11, 28, 21, 0).getTime(), MIN = 60_000, DAY = 86_400_000
let n = 0
const song = (title: string, artist: string, more: Partial<Track> = {}): Track => { const videoId = 'v' + ++n; return { id: 'yt:' + videoId, videoId, title, artist, duration: 220, ...more } }
const heard = (t: Track, end: Heard['end'], at: number, by: Heard['by'] = 'me'): Heard => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, of: t.duration, s: end === 'done' ? 220 : end === 'skip' ? 9 : 90, end, by, at })
const options = (list: Track[], through: Track[] = []): Option[] => list.map((track, rank) => ({ track, through, rank }))
const pick = (o: Option[], c: Partial<Context>, most = 10) => arrange(o, { heard: [], liked: [], now: NOW, random: () => 0.5, ...c }, most)
const names = (p: { track: Track }[]) => p.map(x => x.track.title)

/** Someone who likes both sad songs and party songs, over the last weeks. */
const SAD = ['Judaai Ka Dard', 'Tanha Raat', 'Alone Again', 'Bewafa Dil', 'Broken Heartbreak', 'Tears'], PARTY = ['Party All Night', 'Nachde Raho', 'DJ Bhangra', 'Disco Dance', 'Club Banger', 'Naach Meri Jaan']
const both = [...SAD, ...PARTY].flatMap((title, i) => [8, 5, 3].map(days => heard(song(title, 'Old ' + i), 'done', NOW - days * DAY - i * 4 * MIN))).sort((a, b) => a.at - b.at)
const sadOnes = () => Array.from({ length: 12 }, (_, i) => song(`Dard ${i} Tanha`, 'Sad Singer ' + i)), partyOnes = () => Array.from({ length: 12 }, (_, i) => song(`Party ${i} Dance`, 'Party Singer ' + i))
const mixed = () => { const a = sadOnes(), b = partyOnes(); return a.flatMap((t, i) => [b[i], t]) }
const isSad = (t: Track) => /Dard/.test(t.title)

describe('what someone thinks of a song', () => {
  it('takes a quick skip as no, and finishing as yes', () => {
    const t = song('A', 'B')
    expect(worth(heard(t, 'done', 0))).toBe(1)
    expect(worth(heard(t, 'skip', 0))).toBe(-1)
    expect(worth({ ...heard(t, 'done', 0), s: 8 })).toBe(0)
    expect(worth({ ...heard(t, 'skip', 0), s: 215 })).toBe(1)      // Next was pressed in the last seconds.
    expect(worth({ ...heard(t, 'skip', 0), s: 110 })).toBeCloseTo(0.4)
    expect(worth({ ...heard(t, 'left', 0), s: 5 })).toBe(0)      // Another song was chosen. That says nothing about this one.
    expect(worth(heard(t, 'less', 0))).toBe(-2)
  })
  it('counts recent weeks more', () => {
    const was = song('X', 'Old Love'), is = song('Y', 'New Love')
    const list = [...Array.from({ length: 4 }, (_, i) => heard(was, 'done', NOW - 200 * DAY + i)), heard(was, 'skip', NOW - 2 * DAY), heard(was, 'skip', NOW - DAY), heard(is, 'done', NOW - DAY), heard(is, 'done', NOW - DAY + 1)]
    const o = taste(list, [], NOW)
    expect(o.get('a:new love')!).toBeGreaterThan(0.4)
    expect(o.get('a:old love')!).toBeLessThan(0)
  })
  it('sees what a title says', () => {
    expect(traits(song('Tum Hi Ho', 'Arijit Singh, Mithoon'))).toEqual(expect.arrayContaining(['a:arijit singh', 'a:mithoon', 'l:hi']))
    expect(traits(song('दर्द ए दिल', 'X'))).toEqual(expect.arrayContaining(['m:sad', 'l:hi']))
    expect(traits(song('Tune', 'X', { kind: 'Electronic|Melancholy' }))).toEqual(expect.arrayContaining(['g:electronic', 'm:sad']))
    expect(['Kesariya (Live at Wembley)', 'Kesariya - Arijit Live', 'Live Your Life', 'Tum Hi Ho Remix', 'Tum Hi Ho [Slowed + Reverb]', 'Run for Cover', 'Lo-fi Raat'].map(variant)).toEqual(['live', 'live', '', 'remix', 'slowed', '', 'lofi'])
  })
  it('ends a sitting after an hour of silence', () => {
    const t = song('A', 'B')
    expect(session([heard(t, 'done', NOW - 200 * MIN), heard(t, 'done', NOW - 50 * MIN), heard(t, 'done', NOW - 5 * MIN)], NOW)).toHaveLength(2)
  })
})

describe('the next songs', () => {
  it('go on sad after sad songs', () => {
    const sitting = SAD.slice(0, 4).map((t, i) => heard(song(t, 'Other ' + i), 'done', NOW - (20 - i * 4) * MIN))
    const got = pick(options(mixed()), { heard: [...both, ...sitting] })
    expect(got.filter(p => isSad(p.track)).length).toBeGreaterThanOrEqual(9)
  })
  it('go on with a party after party songs', () => {
    const sitting = PARTY.slice(0, 4).map((t, i) => heard(song(t, 'Other ' + i), 'done', NOW - (20 - i * 4) * MIN))
    const got = pick(options(mixed()), { heard: [...both, ...sitting] })
    expect(got.filter(p => !isSad(p.track)).length).toBeGreaterThanOrEqual(9)
  })
  it('turn away at once after two skips of one kind', () => {
    const party = PARTY.slice(0, 3).map((t, i) => heard(song(t, 'Other ' + i), 'done', NOW - (300 - i * 4) * MIN))
    const skips = [heard(song('Party Time', 'P1'), 'skip', NOW - 2 * MIN, 'auto'), heard(song('Dance Dance', 'P2'), 'skip', NOW - MIN, 'auto')]
    const list = [...both, ...party, ...skips]
    expect([...turnedFrom(session(list, NOW))]).toContain('m:party')
    expect(pick(options(mixed()), { heard: list }).every(p => isSad(p.track))).toBe(true)
  })
  it('do not turn away from a language that was just enjoyed', () => {
    const list = [heard(song('Tum Hi Ho', 'A'), 'done', NOW - 9 * MIN), heard(song('Party Hai', 'B'), 'skip', NOW - 2 * MIN), heard(song('Nachde Hain', 'C'), 'skip', NOW - MIN)]
    expect([...turnedFrom(session(list, NOW))]).toEqual(['m:party'])
  })
  it('stay as they were with too little history', () => {
    expect(enough([])).toBe(false)
    expect(enough(both.slice(0, 9))).toBe(false)
    expect(enough(both.slice(0, 10))).toBe(true)
    expect(enough(Array.from({ length: 50 }, (_, i) => heard(song('S' + i, 'A'), 'skip', NOW - i)))).toBe(false)
    expect(pick(options(mixed()), { heard: [] })).toHaveLength(10)      // And nothing breaks when asked anyway.
    expect(pick([], { heard: both })).toEqual([])
  })
  it('are not all by the one artist who is played most', () => {
    const list = Array.from({ length: 300 }, (_, i) => heard(song('Hit ' + i, 'Arijit Singh'), 'done', NOW - 30 * DAY + i * 100 * MIN))
    const pool = [...Array.from({ length: 30 }, (_, i) => song('Tune ' + i, 'Arijit Singh')), ...Array.from({ length: 15 }, (_, i) => song('Melody ' + i, 'Newcomer ' + i))]
    const got = pick(options(pool), { heard: list }, 20), who = got.map(p => leadArtist(p.track))
    expect(who.some((a, i) => i > 1 && a === who[i - 1] && a === who[i - 2])).toBe(false)
    expect(who.filter(a => a.startsWith('newcomer')).length).toBeGreaterThanOrEqual(6)
  })
  it('count everyone who sings a song, so one voice is not heard three times in a row', () => {
    const pool = Array.from({ length: 24 }, (_, i) => song('Tune ' + i, i % 2 ? `Composer ${i} & Arijit Singh` : i % 4 ? 'Arijit Singh' : 'Singer ' + i))
    const fan = Array.from({ length: 12 }, (_, i) => heard(song('Hit ' + i, 'Arijit Singh'), 'done', NOW - 9 * DAY + i * 100 * MIN))
    const got = pick(options(pool), { heard: fan, before: [song('Now', 'Arijit Singh')] }, 12), his = [true, ...got.map(p => /Arijit/.test(p.track.artist))]
    expect(his.some((a, i) => i > 1 && a && his[i - 1] && his[i - 2])).toBe(false)
    expect(got.length).toBe(12)
  })
  it('are about 7 known and 3 new of every 10', () => {
    const list = Array.from({ length: 60 }, (_, i) => heard(song('Song ' + i, 'Friend ' + (i % 15)), 'done', NOW - 9 * DAY + i * 100 * MIN))
    const pool = [...Array.from({ length: 40 }, (_, i) => song('More ' + i, 'Friend ' + (i % 15))), ...Array.from({ length: 40 }, (_, i) => song('Fresh ' + i, 'Stranger ' + i))]
    const got = pick(options(pool), { heard: list }, 20), fresh = got.map(p => p.track.artist.startsWith('Stranger'))
    expect(fresh.slice(0, 10).filter(Boolean)).toHaveLength(3)
    expect(fresh.slice(10).filter(Boolean)).toHaveLength(3)
    expect(got[0].why).toMatch(/^Because you like Friend/)
    expect(got[2].why).toBe('New for you')
  })
  it('leave out what was heard in the last 2 hours, by any upload', () => {
    const just = heard(song('Kesariya (From "Brahmastra")', 'Arijit Singh'), 'done', NOW - 100 * MIN), before = heard(song('Raabta', 'Arijit Singh'), 'done', NOW - 130 * MIN)
    const got = names(pick(options([song('Kesariya', 'Arijit Singh'), song('Raabta', 'Arijit Singh'), song('Kesariya - Official Video', 'Arijit Singh, Pritam')]), { heard: [...both, before, just] }))
    expect(got).toEqual(['Raabta'])
  })
  it('leave out other versions, unless those are what is played', () => {
    const pool = () => options([song('Tum Hi Ho (Remix)', 'A'), song('Channa Mereya [Slowed + Reverb]', 'B'), song('Raabta (Karaoke)', 'C'), song('Kabira (Live)', 'D'), song('Ilahi', 'E')])
    expect(names(pick(pool(), { heard: both }))).toEqual(['Ilahi'])
    const list = [...both, ...[1, 2].map(i => heard(song(`Tune ${i} (Slowed)`, 'S'), 'done', NOW - i * DAY))]
    expect(names(pick(pool(), { heard: list })).sort()).toEqual(['Channa Mereya [Slowed + Reverb]', 'Ilahi'])
    expect(names(pick(pool(), { heard: both, playing: { track: song('X (Live)', 'Z'), by: 'me' } })).sort()).toEqual(['Ilahi', 'Kabira (Live)'])
  })
  it('never bring back a song after Less like this, and play less by its artist', () => {
    const bad = song('Loud Song', 'Shouter'), list = [...both, heard(bad, 'less', NOW - 3 * DAY)]
    const got = names(pick(options([bad, song('Other Loud Song', 'Shouter'), song('Quiet Song', 'Someone'), song('Third Song', 'Else')]), { heard: list }))
    expect(got).toHaveLength(3)
    expect(got.at(-1)).toBe('Other Loud Song')
  })
  it('say which finished song led to them', () => {
    const seed = song('Tum Hi Ho (From "Aashiqui 2")', 'Mithoon'), known = song('Phir Bhi', 'Old 1'), fresh = song('Unheard', 'Nobody Yet')
    const got = pick(options([known, fresh], [seed]), { heard: [...both, heard(seed, 'done', NOW - 5 * MIN)] })
    expect(Object.fromEntries(got.map(p => [p.track.title, p.why]))).toEqual({ 'Phir Bhi': 'Because you finished Tum Hi Ho', Unheard: 'New for you, like Tum Hi Ho' })
  })
  it('come quickly with a full history', () => {
    const list = Array.from({ length: 5000 }, (_, i) => heard(song(`Song ${i} ${SAD[i % 6]}`, 'Artist ' + (i % 400)), i % 5 ? 'done' : 'skip', NOW - (5000 - i) * 30 * MIN)), pool = options(Array.from({ length: 150 }, (_, i) => song('Pool ' + i, 'Artist ' + (i % 90))))
    const t = performance.now()
    pick(pool, { heard: list }, 40)
    const first = performance.now() - t
    pick(pool, { heard: list }, 40)
    const again = performance.now() - t - first
    console.log(`taste: first ${first.toFixed(0)} ms, then ${again.toFixed(0)} ms`)
    expect(first).toBeLessThan(500)
    expect(again).toBeLessThan(120)
  })
})
