import type { Shelf } from './types'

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
