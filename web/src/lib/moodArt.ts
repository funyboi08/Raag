import { choose } from './art'
import { ytm } from './bridge'
import type { Mood } from './types'

/*
 * YouTube Music lists its categories by name only. The cover on each tile is the first one from that category's own page.
 * It is asked for when the tile comes near the screen, two at a time, and kept on this device for two weeks.
 */
const KEY = 'raag.moods', KEEP = 14 * 86_400_000, AT_ONCE = 2
type Kept = Record<string, { url: string; at: number }>

function read(): Kept {
  try {
    const all = Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept)
    return Object.fromEntries(all.filter(([, k]) => typeof k?.url === 'string' && Date.now() - k.at < KEEP))
  } catch { return {} }
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(kept)) } catch { /* Full or switched off: the covers load again next time. */ } }

const kept = read()
const broken = new Set<string>(), none = new Set<string>(), busy = new Set<string>()
const listeners = new Set<() => void>(), near = new Map<Element, Mood>()
let waiting: Mood[] = [], eye: IntersectionObserver | undefined

function more() {
  while (busy.size < AT_ONCE && waiting.length) {
    const mood = waiting.pop()!      // The newest first: it is the one on screen now.
    busy.add(mood.title)
    ytm<string[]>('moodCovers', { id: mood.id, params: mood.params }).then(list => {
      const url = choose(list.filter(c => !broken.has(c)), new Set(Object.values(kept).map(k => k.url)))
      if (!url) return void none.add(mood.title)
      kept[mood.title] = { url, at: Date.now() }
      save()
      listeners.forEach(fn => fn())
    }, () => { /* No connection, or a slow one: the tile asks again when it next comes near the screen. */ }).finally(() => { busy.delete(mood.title); more() })
  }
}

export const moodArt = {
  of: (mood: Mood) => kept[mood.title]?.url,
  watch(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
  /** Asks for this tile's cover once it is near the screen. */
  when(tile: Element, mood: Mood) {
    eye ??= new IntersectionObserver(seen => {
      for (const s of seen) {
        const m = near.get(s.target)
        if (!m) continue
        waiting = waiting.filter(w => w.title !== m.title)
        if (s.isIntersecting && !kept[m.title] && !busy.has(m.title) && !none.has(m.title)) waiting.push(m)
      }
      more()
    }, { root: document.getElementById('scroller'), rootMargin: '240px 0px' })
    near.set(tile, mood)
    eye.observe(tile)
    return () => { near.delete(tile); eye?.unobserve(tile); waiting = waiting.filter(w => w.title !== mood.title) }
  },
  /** This cover did not load. While offline that says nothing about the cover, so it stays. */
  failed(mood: Mood, url: string) {
    if (!navigator.onLine || kept[mood.title]?.url !== url) return
    broken.add(url)
    delete kept[mood.title]
    save()
    listeners.forEach(fn => fn())
  },
}
