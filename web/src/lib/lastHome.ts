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

/** An account's own playlists only open while it is signed in. Raag's playlists, albums, artists and YouTube Music's public lists always do. */
export const opensForAll = (c: Card) => c.id.startsWith('raag:') || c.kind !== 'playlist' || /^(VL)?RDCLAK/.test(c.id)
