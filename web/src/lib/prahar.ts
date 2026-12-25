/**
 * Hindustani music divides the day into eight prahars and gives each its own ragas.
 * Raag takes the raag of the hour from the current one, and how warm its background light is.
 */
/** `warm` is how much of the light is the accent colour, out of 100. The rest is the secondary one. */
export interface Prahar { from: number; greeting: string; raag: string; deva: string; mood: string; warm: number }

const PRAHARS: Prahar[] = [
  { from: 0, greeting: 'Up late', raag: 'Malkauns', deva: 'मालकौंस', mood: 'Deep and still, for after midnight', warm: 10 },
  { from: 3, greeting: 'Before dawn', raag: 'Lalit', deva: 'ललित', mood: 'The hush just before first light', warm: 30 },
  { from: 6, greeting: 'Good morning', raag: 'Bhairav', deva: 'भैरव', mood: 'Grave and clear, for sunrise', warm: 80 },
  { from: 9, greeting: 'Good morning', raag: 'Todi', deva: 'तोड़ी', mood: 'Tender and searching, for late morning', warm: 90 },
  { from: 12, greeting: 'Good afternoon', raag: 'Brindavani Sarang', deva: 'वृंदावनी सारंग', mood: 'Open and bright, for the midday sun', warm: 100 },
  { from: 15, greeting: 'Good afternoon', raag: 'Bhimpalasi', deva: 'भीमपलासी', mood: 'Warm longing, for the long afternoon', warm: 85 },
  { from: 18, greeting: 'Good evening', raag: 'Yaman', deva: 'यमन', mood: 'Lamps lit, for the first hours of evening', warm: 60 },
  { from: 21, greeting: 'Good evening', raag: 'Bageshri', deva: 'बागेश्री', mood: 'A night raag about waiting', warm: 25 },
]

export function currentPrahar(date = new Date()): Prahar {
  return PRAHARS[Math.floor(date.getHours() / 3)]
}
