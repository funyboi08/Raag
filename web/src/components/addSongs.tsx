import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ytm } from '../lib/bridge'
import { freeSearch } from '../lib/free'
import { normalise } from '../lib/match'
import { useAway } from '../lib/online'
import { ready, type Card, type Shelf, type Suggestions, type Track } from '../lib/types'
import { useLibrary } from '../store/library'
import { useUI, type Sheet } from '../store/ui'
import { addOnYouTube } from '../store/youtube'
import { Art, askAgain, IconButton, Skeleton, useRemote, useSettled } from './bits'
import { Icon } from './Icon'

const tracksOf = (cards: Card[] = []) => cards.map(c => c.track).filter((t): t is Track => !!t)
const songs = (shelves: Shelf[] = []) => tracksOf(shelves.flatMap(s => s.items))
/** Each song once, and only the ones that can go in this playlist. */
const once = (list: Track[], fits: (t: Track) => boolean) => { const seen = new Set<string>(); return list.filter(t => fits(t) && !seen.has(t.id) && seen.add(t.id)) }

/** Finds songs and puts them in a playlist with one press each. It stays open, so several can go in one after the other. */
export function AddSongs({ id, title, youtube }: Omit<Extract<Sheet, { name: 'addSongs' }>, 'name'>) {
  const [text, setText] = useState(''), typed = text.trim(), query = useSettled(typed, 350), q = query.toLowerCase()
  const [list, recents, liked, device] = useLibrary(useShallow(s => [s.playlists.find(p => p.id === id)?.tracks, s.recents, s.liked, s.device])), away = useAway(s => s.away)
  const there = useMemo(() => new Set(list?.map(t => t.id)), [list])
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const change = (set: typeof setMine, key: string, on: boolean) => set(s => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n })
  // The song someone most likely means comes with the suggestions. The full list is often led by covers and remixes.
  const best = useRemote(q && !away ? 'suggest:' + q : null, () => ytm<Suggestions>('suggest', { query }), false)
  const found = useRemote(q && !away ? 'search:songs:' + q : null, () => ytm<Shelf[]>('search', { query, filter: 'songs' }), false)
  const free = useRemote(q && !away && !youtube ? 'search:free:' + q : null, () => freeSearch(query), false)
  const fits = (t: Track) => (youtube ? !!t.videoId : ready(t))
  const parts: [string, Track[]][] = typed
    ? [['On this device', once(device.filter(t => normalise(`${t.title} ${t.artist} ${t.album ?? ''}`).includes(normalise(typed))), fits).slice(0, 6)], ['YouTube Music', found.data || found.error ? once([...tracksOf(best.data?.items), ...songs(found.data)], fits).slice(0, 24) : []], ['Free music', once(songs(free.data), fits).slice(0, 12)]]
    : [['Songs you played or liked', once([...recents, ...liked], fits).slice(0, 30)]]
  const shown = parts.filter(p => p[1].length), waiting = !!typed && !away && (query !== typed || (!found.data && !found.error))
  const inside = (t: Track) => (youtube ? mine : there).has(t.id)

  const press = async (t: Track) => {
    const lib = useLibrary.getState(), say = useUI.getState().say
    if (youtube) {
      if (mine.has(t.id) || busy.has(t.id)) return
      change(setBusy, t.id, true)
      try {
        if (!(await addOnYouTube(id, [t]))) say(`Already in ${title}`)
        change(setMine, t.id, true)
        askAgain('coll:' + id)
      } catch (e) { say((e as Error).message) } finally { change(setBusy, t.id, false) }
    } else if (!there.has(t.id)) { lib.addTo(id, [t]); change(setMine, t.id, true) }
    // A second press takes back what was put in just now. Songs that were there before are safe from a slip of the finger.
    else if (mine.has(t.id)) { lib.edit(id, p => ({ ...p, tracks: p.tracks.filter(x => x.id !== t.id) })); change(setMine, t.id, false) }
    else say(`Already in ${title}`)
  }
  return (
    <>
      <header className="sheet-head"><h2>Add to {title}</h2><IconButton label="Close" icon="close" size={20} onClick={() => useUI.getState().set({ sheet: null })} /></header>
      <form className="field glass" role="search" onSubmit={e => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur() }}><Icon name="search" size={20} />
        <input autoFocus aria-label={`Search for songs to add to ${title}`} placeholder="Search for a song or artist" value={text} enterKeyHint="search" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} onChange={e => setText(e.target.value)} maxLength={200} />
        {text && <IconButton label="Clear search" icon="close" size={18} onClick={() => setText('')} />}</form>
      <div className="sheet-scroll pick">
        {shown.map(([name, tracks]) => (
          <section key={name} aria-label={name}><h3 className="field-label">{name}</h3>
            {tracks.map(t => { const on = inside(t); return (
              <button key={t.id} type="button" className="menu-item" aria-pressed={on} aria-busy={busy.has(t.id) || undefined} aria-label={`${on ? 'Added' : 'Add'}: ${t.title}, ${t.artist}`} onClick={() => void press(t)}>
                <Art url={t.art} seed={t.title} px={40} /><span className="row-text"><span className="row-title">{t.title}</span><span className="row-sub">{t.artist || 'Unknown artist'}</span></span><span className={on ? 'picked' : 'pick-mark'}><Icon name={on ? 'check' : 'plus'} size={20} /></span>
              </button>) })}
          </section>))}
        {waiting && !shown.length && <Skeleton rows={4} />}
        {!waiting && !shown.length && <p className="note">{!typed ? 'Songs you find show up here. Press one to add it.' : away ? 'Searching needs internet. Songs on this device show up here without it.' : found.error ?? `Nothing for “${typed}”. Check the spelling or try the artist’s name.`}</p>}
      </div>
    </>
  )
}
