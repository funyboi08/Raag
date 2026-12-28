import type { Card, Shelf } from './types'

const KEY = 'raag.home'
type Page = { shelves: Shelf[] }

function read(): Page | undefined {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? undefined } catch { return undefined }
}

/** The home page from last time. It never leaves this device, and signing in or out drops it. */
export const lastHome = {
  page: read(),
  keep(p: Page) { try { localStorage.setItem(KEY, JSON.stringify({ shelves: p.shelves })) } catch { /* Full or switched off: the next launch just loads as usual. */ } },
  drop() { this.page = undefined; try { localStorage.removeItem(KEY) } catch { /* Nothing kept. */ } },
}

const WHO = 'raag.account'
/** Remembers who is signed in, '' for no one. True when that is not who it was the last time, also across launches. */
export function newAccount(who: string): boolean {
  try {
    const last = localStorage.getItem(WHO)
    if (last !== who) localStorage.setItem(WHO, who)
    return last !== null && last !== who
  } catch { return false }
}

const NAME = 'raag.name'
type Who = { signedIn: boolean; name: string; photo: string; premium: boolean; keeps?: boolean; id: string }
/** Without internet YouTube Music cannot say who is signed in, so Raag shows who it was the last time. It holds no sign-in. */
export const remember = (a: Who) => { try { if (a.signedIn) localStorage.setItem(NAME, JSON.stringify(a)); else localStorage.removeItem(NAME) } catch { /* Only the name is missing then. */ } }
export function lastAccount(): Partial<Who> { try { return JSON.parse(localStorage.getItem(NAME) ?? '{}') } catch { return {} } }

/** An account's own playlists only open while it is signed in. Raag's playlists, albums, artists and YouTube Music's public lists always do. */
export const opensForAll = (c: Card) => c.id.startsWith('raag:') || c.kind !== 'playlist' || /^(VL)?RDCLAK/.test(c.id)
