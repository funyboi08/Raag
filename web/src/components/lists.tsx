import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { clockText } from '../lib/text'
import type { Card, Shelf, Track } from '../lib/types'
import { useAway } from '../lib/online'
import { useLibrary } from '../store/library'
import { isKept, playsOffline } from '../store/offline'
import { playAll, playSong, usePlayer } from '../store/player'
import { smart } from '../store/taste'
import { useUI } from '../store/ui'
import { Art, Bars, cx, IconButton, placeIcon } from './bits'
import { Icon } from './Icon'

interface RowProps { track: Track; onPlay(): void; onMenu(): void; number?: number; plain?: boolean; sub?: string }

export const Row = memo(function Row({ track, onPlay, onMenu, number, plain, sub }: RowProps) {
  const [here, moving] = usePlayer(useShallow(s => { const on = s.queue[s.index]?.id === track.id; return [on, on && s.status === 'playing'] }))
  const kept = useLibrary(s => isKept(track, s.kept)), away = useAway(s => s.away), plays = kept || (away && playsOffline(track))
  return (
    <div className={cx('row', here && 'here', (track.missing || (away && !plays)) && 'missing')}>
      <button type="button" className="row-main" onClick={onPlay} onContextMenu={e => { e.preventDefault(); onMenu() }}>
        {!plain && <Art url={track.art} seed={track.title} px={48} />}
        {plain && number !== undefined && <span className="row-number">{here ? <Bars still={!moving} /> : number}</span>}
        <span className="row-text">
          <span className="row-title">{track.title}</span>
          <span className="row-sub">{plays && <span className="keeps" role="img" aria-label="Plays without internet" title="Plays without internet"><Icon name="download" size={14} weight={2.2} /></span>}{track.missing ? 'No match found' : sub ?? (track.artist || 'Unknown artist')}</span>
        </span>
        {track.album && !sub && <span className="row-album">{track.album}</span>}
        {here && !plain && <Bars still={!moving} />}
        {!!track.duration && <span className="row-time">{clockText(track.duration)}</span>}
      </button>
      <IconButton label={`More for ${track.title}`} icon="dots" size={20} onClick={onMenu} />
    </div>
  )
})

const ROW = 64

interface Act { play(i: number): void; menu(i: number): void }
/** One song of a long list. What its buttons do comes from `act`, which never changes, so scrolling draws only the rows that are new. */
const ListRow = memo(function ListRow({ track, index, plain, sub, act }: { track: Track; index: number; plain?: boolean; sub?: string; act: Act }) {
  return <Row track={track} number={index + 1} plain={plain} sub={sub} onPlay={() => act.play(index)} onMenu={() => act.menu(index)} />
})
/** The rows change this many at a time, not one by one. */
const STEP = 6

/** Draws only the rows near the viewport, so a 5,000-song list scrolls like a short one. */
export function TrackList({ tracks, from, playlistId, youtube, plain, sub, onEnd, onPick, loose }: { tracks: Track[]; /** Search results: not a list to play through once Raag knows what fits. */ loose?: boolean; sub?(t: Track): string; from?: Card; playlistId?: string; youtube?: { id: string; title: string }; plain?: boolean; onEnd?(): void; onPick?(t: Track): void }) {
  const box = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState<[number, number]>([0, 24])
  const end = useRef(onEnd)
  end.current = onEnd
  const now = useRef<Act>(undefined), [act] = useState<Act>(() => ({ play: i => now.current!.play(i), menu: i => now.current!.menu(i) }))
  now.current = {
    play: i => { const t = tracks[i]; onPick?.(t); if (loose && smart()) void playSong(t); else playAll(tracks, i, from) },
    menu: i => useUI.getState().set({ sheet: { name: 'track', track: tracks[i], playlistId, youtube, index: i } }),
  }
  useLayoutEffect(() => {
    const view = document.getElementById('scroller')
    if (!view) return
    // Where the list begins in the page, and how much of it shows. Asking for that while scrolling makes the browser lay the page out again.
    let frame = 0, start = 0, height = 0
    const place = () => { if (box.current) { start = box.current.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop; height = view.clientHeight } }
    const measure = () => {
      frame = 0
      if (!box.current) return
      const top = view.scrollTop - start
      const a = Math.max(0, Math.floor(top / ROW / STEP) * STEP - 8), b = Math.min(tracks.length, Math.ceil((top + height) / ROW / STEP) * STEP + 8)
      setRange(r => (r[0] === a && r[1] === b ? r : [a, Math.max(a, b)]))
      if (b >= tracks.length) end.current?.()
    }
    const ask = () => { frame ||= requestAnimationFrame(measure) }
    place(); measure()
    // What stands above the list can grow or go away.
    const moved = new ResizeObserver(() => { place(); ask() })
    moved.observe(view)
    for (let e: HTMLElement | null = box.current; e && e !== view; e = e.parentElement) for (const x of e.parentElement?.children ?? []) if (x !== view) moved.observe(x)
    view.addEventListener('scroll', ask, { passive: true })
    return () => { view.removeEventListener('scroll', ask); moved.disconnect(); cancelAnimationFrame(frame) }
  }, [tracks.length])
  return (
    <div ref={box} className={cx('tracks', plain && 'plain')} style={{ height: tracks.length * ROW }}>
      <div style={{ transform: `translateY(${range[0] * ROW}px)` }}>
        {tracks.slice(range[0], range[1]).map((t, i) => {
          const index = range[0] + i
          return <ListRow key={index + t.id} track={t} index={index} plain={plain} sub={sub?.(t)} act={act} />
        })}
      </div>
    </div>
  )
}

export const Tile = memo(function Tile({ card, onPress }: { card: Card; onPress?(): void }) {
  return (
    <button type="button" className={cx('tile', card.kind === 'artist' && 'round')} onClick={onPress ?? (() => (card.track ? playSong(card.track) : useUI.getState().openCard(card)))}>
      <Art url={card.art} seed={card.title} px={176} />
      <span className="tile-title">{card.title}</span>
      <span className="tile-sub">{card.subtitle}</span>
    </button>
  )
})

/** Sideways list. A mouse gets drag-free arrows on hover; touch and trackpads just scroll. */
export function Rail({ children, className, full }: { children: ReactNode; className?: string; full?: number }) {
  const el = useRef<HTMLDivElement>(null)
  const [edge, setEdge] = useState<[boolean, boolean]>([true, true])
  useEffect(() => {
    const n = el.current!
    const look = () => setEdge(e => { const a = n.scrollLeft < 8, b = n.scrollLeft + n.clientWidth > n.scrollWidth - 8; return e[0] === a && e[1] === b ? e : [a, b] })
    look()
    n.addEventListener('scroll', look, { passive: true })
    addEventListener('resize', look)
    return () => { n.removeEventListener('scroll', look); removeEventListener('resize', look) }
  }, [children])
  /** Moves by as many whole covers as are showing. */
  const move = (d: number) => {
    const n = el.current!, gap = parseFloat(getComputedStyle(n).columnGap) || 0, step = ((n.children[0] as HTMLElement)?.offsetWidth ?? 160) + gap
    n.scrollBy({ left: d * step * Math.max(1, Math.floor((n.clientWidth + gap) / step)), behavior: 'smooth' })
  }
  return (
    <div className="rail-wrap">
      <div ref={el} className={cx('rail', className)} style={full ? { '--full': full } as CSSProperties : undefined}>{children}</div>
      {!edge[0] && <IconButton glass className="rail-arrow left" label="Scroll left" icon="back" size={18} onClick={() => move(-1)} />}
      {!edge[1] && <IconButton glass className="rail-arrow right" label="Scroll right" icon="back" size={18} onClick={() => move(1)} />}
    </div>
  )
}

/** Opens the page with everything of which this row shows the beginning. */
export function ShowAll({ shelf, by }: { shelf: Shelf; by?: string }) {
  const { id, params } = shelf.more!
  return <button type="button" className="text-btn" aria-label={`Show all: ${shelf.title}`} onClick={() => useUI.getState().go({ name: 'collection', id, params, kind: 'playlist', title: by ? `${shelf.title}: ${by}` : shelf.title })}>Show all</button>
}

export const ShelfView = memo(function ShelfView({ shelf }: { shelf: Shelf }) {
  const tracks = shelf.items.map(i => i.track).filter((t): t is Track => !!t)
  return (
    <section className="shelf">
      {shelf.title && (shelf.more ? <div className="shelf-head"><h2>{shelf.title}</h2><ShowAll shelf={shelf} /></div> : <h2>{shelf.title}</h2>)}
      {shelf.layout === 'cards'
        ? <Rail>{shelf.items.map((c, i) => <Tile key={i + c.id} card={c} />)}</Rail>
        : <Rail className="songs" full={Math.ceil(shelf.items.length / 4)}>{shelf.items.map((c, i) => c.track
            ? <Row key={i + c.id} track={c.track} onPlay={() => (tracks.length > 3 ? playAll(tracks, tracks.indexOf(c.track!)) : playSong(c.track!))} onMenu={() => useUI.getState().set({ sheet: { name: 'track', track: c.track! } })} />
            : <CardRow key={i + c.id} card={c} />)}</Rail>}
    </section>
  )
})

export function CardRow({ card, right, icon, onPick }: { card: Card; right?: ReactNode; icon?: string; onPick?(): void }) {
  return (
    <div className="row">
      <button type="button" title={card.title} className={cx('row-main', card.kind === 'artist' && 'round')} onClick={onPick ?? (() => useUI.getState().openCard(card))}>
        <Art url={card.art} seed={card.title} px={48} icon={icon ?? placeIcon(card.id)} />
        <span className="row-text"><span className="row-title">{card.title}</span><span className="row-sub">{card.subtitle}</span></span>
      </button>
      {right}
    </div>
  )
}
