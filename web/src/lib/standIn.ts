/* Development only: lets the interface run in a plain browser with made-up songs. Never part of a release build. */
import { emit, useWebStandIn } from './bridge'
import { filmTracks, PRAHARS } from './prahar'
import type { Card, Shelf, Track } from './types'

const NAMES = ['Kesar', 'Sanjh Ka Tara', 'Neel', 'Boondein', 'Dhoop', 'Long Way to Jaisalmer', 'Gulmohar', 'रात की रानी', 'Tanpura at Six', 'Monsoon Letters', 'Chhat', 'Mehfil']
const track = (i: number): Track => ({ id: 'yt:demo' + i, videoId: 'demo' + i, title: NAMES[i % 12] + (i > 11 ? ` ${i}` : ''), artist: ['The Prahar Trio', 'Example Artist', 'Sample Ensemble'][i % 3], album: 'Stand-in album', duration: 150 + ((i * 37) % 160) })
const tracks = Array.from({ length: 800 }, (_, i) => track(i))
const song = (t: Track): Card => ({ kind: 'song', id: t.id, title: t.title, subtitle: t.artist, track: t })
const cards = (n: number, kind: Card['kind'] = 'playlist'): Card[] => Array.from({ length: 9 }, (_, i) => ({ kind, id: `VLdemo${n}${i}`, title: NAMES[(i * 5 + n) % 12], subtitle: 'Stand-in playlist' }))
const home: Shelf[] = [{ title: 'Song mixes', layout: 'songs', items: tracks.slice(0, 12).map(song) }, { title: 'Made for a slow evening', layout: 'cards', items: cards(1) }, { title: 'Artists to know', layout: 'cards', items: cards(2, 'artist') }]

const film = (q: string): Shelf[] | undefined => { const all = PRAHARS.flatMap(filmTracks), i = all.findIndex(t => `${t.title} ${t.artist}` === q); return i < 0 ? undefined : [{ title: 'Songs', layout: 'songs', items: [song({ ...all[i], id: 'yt:demo' + i, videoId: 'demo' + i, duration: 200 + i })] }] }

export function install() {
  let now = { id: '', at: 0, of: 0, on: false }
  setInterval(() => { if (!now.on) return; now.at += 0.5; emit('ytm.time', { at: now.at, of: now.of, videoId: now.id }); if (now.at >= now.of) { now.on = false; emit('ytm.state', { state: 'ended', ad: false, videoId: now.id }) } }, 500)
  const state = (s: string) => emit('ytm.state', { state: s, ad: false, videoId: now.id })
  const here = new Map<string, Track>(), held = () => emit('ytm.held', { sure: true, songs: [...here.values()].map(track => ({ track, state: 'here' })) })
  const answer = async (m: string, p: any): Promise<any> => {
    switch (m) {
      // ?slow=8000 answers as late as YouTube's page does right after opening.
      case 'status': await new Promise(r => setTimeout(r, +(new URLSearchParams(location.search).get('slow') ?? 0))); return new URLSearchParams(location.search).has('devices') ? { signedIn: true, name: 'Example', photo: '', premium: true, keeps: true, id: 'example' } : { signedIn: false, name: '', photo: '', premium: false, id: '' }
      case 'home': return { shelves: home }
      case 'search': return film(p.query) ?? [{ title: 'Songs', layout: 'songs', items: tracks.slice(0, 20).map(song), next: '1' }]
      case 'suggest': { const q = p.query.toLowerCase(); return { words: NAMES.filter(n => n.toLowerCase().includes(q)).map(n => n.toLowerCase()).slice(0, 5), items: tracks.filter(t => t.title.toLowerCase().includes(q)).slice(0, 4).map(song) } }
      case 'moods': return ['Romance', 'Feel good', 'Party', 'Relax', 'Commute', 'Focus', 'Sleep', 'Monsoon', 'Country & Americana', 'Hindustani classical', 'Dance & electronic', 'Indie'].map(title => ({ title, color: '#fff', id: 'm' + title }))
      case 'mood': return home.slice(1)
      case 'moodCovers': return ['#c96f4a', '#7a86c9', '#d9b45b', '#6fa58c'].map((c, i) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="${c}"/><circle cx="${(p.id.length * 2 + i) % 9}" cy="5" r="3" fill="#fff8"/><text y="8" font-size="1">${p.id.replace(/&/g, 'and')}</text></svg>`)}`)
      case 'library': return cards(3).slice(0, 3).map((c, i) => ({ ...c, id: `VLown${i}`, own: i < 2 }))
      case 'mine': return p.what === 'artists' ? { items: cards(4, 'artist') } : p.what === 'albums' ? { items: [] } : { items: tracks.slice(0, 25).map(song), next: '1' }
      case 'part': return { items: tracks.slice(25 * p.next, 25 * p.next + 25).map(song), next: p.next < 6 ? String(+p.next + 1) : undefined }
      case 'keep': return new Promise(done => setTimeout(() => { here.set(p.videoId, tracks.find(t => t.videoId === p.videoId)!); held(); done(true) }, 900))
      case 'unkeep': for (const id of p.videoIds) here.delete(id); held(); return null
      case 'room': return here.size * 6_400_000
      case 'add': return p.videoIds.length
      case 'takeOut': return null
      case 'make': return 'PLnew'
      case 'collection': return { id: p.id, own: p.id.startsWith('VLown') || undefined, kind: 'playlist', title: 'Stand-in playlist', subtitle: 'Example Artist', detail: 'Album, 2026', tracks: p.id.startsWith('VLown') ? tracks.map((t, i) => ({ ...t, spot: 'row' + i })) : tracks, shelves: [] }
      case 'radio': return tracks.slice(20, 60)
      case 'lyrics': return { text: Array.from({ length: 24 }, (_, i) => `Stand-in lyric line ${i + 1}`).join('\n'), source: 'Stand-in lyrics' }
      case 'load': now = { id: p.videoId, at: p.at, of: tracks.find(t => t.videoId === p.videoId)?.duration ?? 200, on: true }; return setTimeout(() => state('playing'), 200) && null
      case 'play': now.on = true; state('playing'); return null
      case 'pause': now.on = false; state('paused'); return null
      case 'seek': now.at = p.at; return null
      case 'streaming': return { codec: 'Opus', kbps: 133 }
      default: return null
    }
  }
  const output = (id: string, name: string, kind: string, on: boolean, level: number | null) => ({ id, name, kind, on, level, joins: true })
  const outputs = { many: true, ask: false, panel: false, list: [output('a', 'MacBook Air Speakers', 'builtin', false, 0.6), output('b', 'Example Buds 3', 'bluetooth', true, 0.7), output('c', 'Kitchen speaker with a rather long name', 'bluetooth', true, 0.4)] }
  const other = { id: '00000000000000aa', name: 'Example Phone', kind: 'android', near: true, same: true, known: false, on: false, asking: '', code: '', offset: 0 }
  const devices = () => emit('link.devices', { running: true, blocked: false, me: '00000000000000bb', list: [{ ...other }] })
  const file = { id: '', at: 0, of: 0, on: false }
  const fileState = (state: string) => emit('device.state', { id: file.id, state })
  setInterval(() => { if (file.on) emit('device.time', { id: file.id, at: (file.at += 0.5), of: file.of }) }, 500)
  const shellDoes: Record<string, (p: any) => void> = {
    'device.load': p => { Object.assign(file, { id: p.id, at: p.at, of: p.id.startsWith('radio:') ? 0 : 240, on: true }); setTimeout(() => fileState('playing'), 200) },
    'device.play': () => { if (file.id) { file.on = true; fileState('playing') } },
    'device.pause': () => { if (file.on) { file.on = false; fileState('paused') } },
    'device.seek': p => { file.at = p.at },
    'song.fetch': p => { [30, 60, 90].forEach((n, i) => setTimeout(() => emit('song.part', { id: p.id, part: n }), 500 * (i + 1))); setTimeout(() => emit(p.id.endsWith('bad') ? 'song.failed' : 'song.kept', { id: p.id }), 2000) },
    'song.keep': p => { setTimeout(() => emit('song.kept', { id: p.id }), 1500) },
    'outputs.play': p => outputs.list.forEach(o => { o.on = p.ids.includes(o.id) }),
    'link.start': () => setTimeout(devices, 300),
    'link.connect': () => { Object.assign(other, { asking: 'them', code: '4821' }); devices(); setTimeout(() => { Object.assign(other, { asking: '', code: '', known: true, on: true }); devices(); emit('link.message', { id: other.id, offset: 0, data: { k: 'last', queue: tracks.slice(4, 30), index: 2, at: 83, when: Date.now(), playing: true } }) }, 2500) },
  }
  useWebStandIn((id, method, params) => setTimeout(async () => {
    shellDoes[method]?.(params)
    const shell: Record<string, unknown> = { 'device.list': [], about: { version: '1.5', equaliser: true, ytmApp: true }, 'cache.size': { songs: 31e6, pages: 48e6 }, 'songs.have': params?.ids, outputs }
    const m = method === 'ytm' ? await answer(params.method, params.params) : shell[method] ?? null
    ;(window as any).__raagEmit(JSON.stringify({ type: 'reply', id, ok: true, result: m }))
  }, 60))
}
