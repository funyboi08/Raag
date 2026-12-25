import { importedTrack } from './importers'
import { normalise } from './match'
import type { Card, Track } from './types'

/**
 * Hindustani music divides the day into eight prahars and gives each its own ragas.
 * Raag takes the raag of the hour from the current one, and how warm its background light is.
 */
export interface Prahar {
  from: number; hours: string; greeting: string; raag: string; deva: string; mood: string
  /** How much of the light is the accent colour, out of 100. The rest is the secondary one. */
  warm: number
  why: string; hear: string
  /** Other ways its name is spelled in song titles. */
  also: string[]
  /** Title, singers, film, year. Each one is listed under this raag in at least one published source. */
  films: [string, string, string, number][]
}

/** Spellings to look for in a library of recordings. Kalyan is also a family of other raags there. */
export const freeNames = (p: Prahar) => [p.raag, ...p.also].filter(n => n !== 'kalyan')

export const PRAHARS: Prahar[] = [
  { from: 0, hours: '12 to 3 am', greeting: 'Up late', raag: 'Malkauns', deva: 'मालकौंस', mood: 'Deep and still, for after midnight', warm: 10,
    why: 'A late night raag, kept for the quiet hours after midnight.', hear: 'It uses only five notes and leaves out Re and Pa. Notice how much space that leaves around each one.', also: ['malkosh', 'malkaush', 'malkans'],
    films: [['Man Tarapat Hari Darshan', 'Mohammed Rafi', 'Baiju Bawra', 1952], ['Aadha Hai Chandrama Raat Aadhi', 'Mahendra Kapoor, Asha Bhosle', 'Navrang', 1959]] },
  { from: 3, hours: '3 to 6 am', greeting: 'Before dawn', raag: 'Lalit', deva: 'ललित', mood: 'The hush just before first light', warm: 30,
    why: 'Sung at dawn, when the night has not quite ended.', hear: 'It has two kinds of Ma, the natural one and the raised one, and no Pa. That is why it sounds a little unsettled.', also: ['lalat'],
    films: [['Ek Shahenshah Ne Banwa Ke Haseen Taj Mahal', 'Mohammed Rafi, Lata Mangeshkar', 'Leader', 1964], ['Tu Hai Mera Prem Devta', 'Mohammed Rafi, Manna Dey', 'Kalpana', 1960], ['Pritam Daras Dikhao', 'Lata Mangeshkar, Manna Dey', 'Chacha Zindabad', 1959]] },
  { from: 6, hours: '6 to 9 am', greeting: 'Good morning', raag: 'Bhairav', deva: 'भैरव', mood: 'Grave and clear, for sunrise', warm: 80,
    why: 'A sunrise raag, and often the one that opens a morning concert.', hear: 'Re and Dha are lowered and held with a slow sway. They give it its serious sound.', also: ['bhairon'],
    films: [['Jago Mohan Pyare', 'Lata Mangeshkar', 'Jagte Raho', 1956], ['Mohe Bhool Gaye Sanwariya', 'Lata Mangeshkar', 'Baiju Bawra', 1952]] },
  { from: 9, hours: '9 am to 12', greeting: 'Good morning', raag: 'Todi', deva: 'तोड़ी', mood: 'Tender and searching, for late morning', warm: 90,
    why: 'A raag for the late morning, before the day grows hot.', hear: 'Re, Ga and Dha are lowered and Ma is raised. The tune leans on them and takes its time to settle.', also: ['todee'],
    films: [['Insaan Bano', 'Mohammad Rafi', 'Baiju Bawra', 1952], ['Eri Main To Prem Diwani', 'Vani Jairam', 'Meera', 1979]] },
  { from: 12, hours: '12 to 3 pm', greeting: 'Good afternoon', raag: 'Brindavani Sarang', deva: 'वृंदावनी सारंग', mood: 'Open and bright, for the midday sun', warm: 100,
    why: 'A midday raag, named after Vrindavan, the town of Krishna’s childhood.', hear: 'Ni is natural on the way up and lowered on the way down. Ga and Dha are left out, so it stays light.', also: ['brindabani sarang', 'vrindavani sarang', 'vrindabani sarang', 'brindavan sarang', 'sarang'],
    films: [['Jadugar Saiyan', 'Lata Mangeshkar', 'Nagin', 1954], ['Kare Kare Badra', 'Lata Mangeshkar', 'Bhabhi', 1957], ['Jhananana Jhan Baje Payaliya', 'Mohammed Rafi, Lata Mangeshkar', 'Rani Roopmati', 1959]] },
  { from: 15, hours: '3 to 6 pm', greeting: 'Good afternoon', raag: 'Bhimpalasi', deva: 'भीमपलासी', mood: 'Warm longing, for the long afternoon', warm: 85,
    why: 'An afternoon raag. Some musicians start it as early as noon.', hear: 'It climbs on five notes and comes down on all seven, and it keeps coming back to rest on Ma.', also: ['bheempalasi', 'bhimpalas', 'bhimplasi', 'bheemplasi'],
    films: [['Naino Mein Badra Chhaye', 'Lata Mangeshkar', 'Mera Saaya', 1966], ['Khilte Hain Gul Yahan', 'Kishore Kumar', 'Sharmeelee', 1971], ['Kuchh Dil Ne Kaha', 'Lata Mangeshkar', 'Anupama', 1966]] },
  { from: 18, hours: '6 to 9 pm', greeting: 'Good evening', raag: 'Yaman', deva: 'यमन', mood: 'Lamps lit, for the first hours of evening', warm: 60,
    why: 'For the first part of the night. It is usually the first raag a student learns.', hear: 'All seven notes, and only one of them is changed: Ma is raised. That one note gives it its glow.', also: ['kalyan', 'eman'],
    films: [['Abhi Na Jao Chhod Kar', 'Mohammed Rafi, Asha Bhosle', 'Hum Dono', 1961], ['Ehsan Tera Hoga Mujh Par', 'Mohammed Rafi', 'Junglee', 1961], ['Hothon Se Chhu Lo Tum', 'Jagjit Singh', 'Prem Geet', 1981]] },
  { from: 21, hours: '9 pm to 12', greeting: 'Good evening', raag: 'Bageshri', deva: 'बागेश्री', mood: 'A night raag about waiting', warm: 25,
    why: 'For the later evening. People often hear in it someone waiting for the one they love.', hear: 'Ga and Ni are lowered, and the tune keeps leaning on Ma, as if it does not want to leave.', also: ['bageshree', 'bagesri', 'bageshwari'],
    films: [['Radha Na Bole Na Bole', 'Lata Mangeshkar', 'Azaad', 1955], ['Jaag Dard-E-Ishq Jaag', 'Hemant Kumar, Lata Mangeshkar', 'Anarkali', 1953], ['Aaja Re Pardesi', 'Lata Mangeshkar', 'Madhumati', 1958]] },
]

export const currentPrahar = (date = new Date()): Prahar => PRAHARS[Math.floor(date.getHours() / 3)]
export const praharOf = (raag: string) => PRAHARS.find(p => p.raag === raag)

/** The film songs as tracks without a match yet, the same as an imported playlist. */
export const filmTracks = (p: Prahar): Track[] => p.films.map(([title, artist, album]) => ({ ...importedTrack('ytmusic', { title, artist, album }), from: undefined }))

/** Search brings back other things too. Keep what names the raag, unless that leaves next to nothing. */
export function inRaag(p: Prahar, tracks: Track[]): Track[] {
  const names = [p.raag, ...p.also].map(normalise)
  const kept = tracks.filter(t => { const text = normalise(`${t.title} ${t.album ?? ''}`); return names.some(n => text.includes(n)) })
  return kept.length > 3 ? kept : tracks
}

/** What Jump back in shows for it. `openCard` knows this id. */
export const raagCard = (p: Prahar): Card => ({ kind: 'playlist', id: 'raag:of:' + p.raag, title: 'Raag ' + p.raag, subtitle: p.hours })
