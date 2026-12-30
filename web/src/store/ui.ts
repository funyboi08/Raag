import { create } from 'zustand'
import { lastAccount } from '../lib/lastHome'
import type { Card, CardKind, ImportedList, Mood } from '../lib/types'

export type Tab = 'home' | 'search' | 'library' | 'create'
export type Route =
  | { name: Tab }
  | { name: 'collection'; id: string; kind: CardKind; title: string; art?: string; params?: string }
  | { name: 'playlist'; id: string }
  | { name: 'liked' } | { name: 'device' } | { name: 'offline' } | { name: 'accounts' } | { name: 'settings' } | { name: 'downloads' }
  | { name: 'mood'; mood: Mood } | { name: 'day' } | { name: 'free' } | { name: 'raag'; raag: string }

export type Sheet =
  | { name: 'import'; list?: ImportedList }
  /** `youtube`: the playlist of this account on YouTube Music that the song was opened from. */
  | { name: 'track'; index?: number; playlistId?: string; youtube?: { id: string; title: string }; track: import('../lib/types').Track }
  | { name: 'addTo'; tracks: import('../lib/types').Track[] }
  | { name: 'newPlaylist'; tracks?: import('../lib/types').Track[] }
  | { name: 'playlistMenu'; id: string }
  /** `youtube`: a playlist of the account on YouTube Music, not one that Raag keeps. */
  | { name: 'addSongs'; id: string; title: string; youtube?: boolean }
  /** What to download, and where YouTube Music has it. */
  | { name: 'save'; title: string; tracks: import('../lib/types').Track[]; page?: { videoId: string } | { list: string } | { browse: string }; playlistId?: string }
  | { name: 'sleep' } | { name: 'download' } | { name: 'devices' }

/** A message with a heading. `free` offers the free music. */
export interface Note { title?: string; free?: boolean }
/** A page, and how far down it was when you left it. */
export interface Entry { route: Route; top: number }
interface UI {
  stack: Entry[]
  full: boolean
  sheet: Sheet | null
  toast: ({ text: string; key: number } & Note) | null
  account: { ready: boolean; failed: boolean; signedIn: boolean; name: string; photo: string; premium: boolean; /** YouTube Music lets this account download songs inside Raag. */ keeps?: boolean; id: string }
  go(route: Route): void
  tab(tab: Tab): void
  back(): boolean
  openCard(card: Card): void
  set(p: Partial<UI>): void
  say(text: string, note?: Note): void
}

const scroller = () => document.getElementById('scroller')

let toastKey = 0, homeTop = 0
export const useUI = create<UI>((set, get) => ({
  stack: [{ route: { name: 'home' }, top: 0 }],
  full: false,
  sheet: null,
  toast: null,
  // YouTube Music's page takes some seconds to say who is signed in. Until then Raag goes by what this account could do the last time.
  account: { ready: false, failed: false, signedIn: false, name: '', photo: '', premium: false, keeps: lastAccount().keeps, id: '' },
  go(route) {
    const { stack } = get()
    const kept = stack.map((e, i) => (i === stack.length - 1 ? { ...e, top: scroller()?.scrollTop ?? 0 } : e))
    set({ stack: [...kept, { route, top: 0 }], full: false, sheet: null })
  },
  tab(tab) {
    const { stack } = get()
    if (stack.length === 1 && stack[0].route.name === tab) return scroller()?.scrollTo({ top: 0, behavior: 'smooth' })
    if (stack.length === 1 && stack[0].route.name === 'home') homeTop = scroller()?.scrollTop ?? 0
    else if (stack[0].route.name === 'home') homeTop = stack[0].top
    set({ stack: [{ route: { name: tab }, top: tab === 'home' ? homeTop : 0 }], full: false, sheet: null })
  },
  back() {
    const { sheet, full, stack } = get()
    if (sheet) set({ sheet: null })
    else if (full) set({ full: false })
    else if (stack.length > 1) set({ stack: stack.slice(0, -1) })
    else if (stack[0].route.name !== 'home') get().tab('home')
    else return false
    return true
  },
  openCard(card) {
    if (card.id.startsWith('raag:of:')) get().go({ name: 'raag', raag: card.id.slice(8) })
    else if (card.id.startsWith('raag:')) {
      const id = card.id.slice(5)
      get().go(id === 'liked' || id === 'device' || id === 'downloads' || id === 'offline' ? { name: id } : { name: 'playlist', id })
    } else get().go({ name: 'collection', id: card.id, kind: card.kind, title: card.title, art: card.art, params: card.params })
  },
  set,
  say(text, note) {
    const key = ++toastKey
    set({ toast: { text, key, ...note } })
    setTimeout(() => { if (get().toast?.key === key) set({ toast: null }) }, note?.title ? 7000 : 3600)
  },
}))
;(window as any).__raagBack = () => useUI.getState().back()
