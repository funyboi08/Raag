import { memo, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { pigment, sizedArt } from '../lib/art'
import { platform } from '../lib/bridge'
import { drawn } from '../lib/cover'
import { useAway } from '../lib/online'
import { pages, shorter, inside } from '../lib/pages'
import { saving } from '../store/settings'
import { Icon } from './Icon'

export const cx = (...names: (string | false | undefined | null)[]) => names.filter(Boolean).join(' ')

export const Art = memo(function Art({ url, seed, px, className, eager, icon }: { url?: string; seed: string; px: number; className?: string; eager?: boolean; icon?: string }) {
  const [ok, setOk] = useState<string>(), [bad, setBad] = useState<string>()      // The address that loaded or failed.
  const src = drawn(sizedArt(url, Math.round(px * (saving() ? 1 : Math.min(2, window.devicePixelRatio || 1)))))
  if (icon) return <span className={cx('art art-icon', className)}><Icon name={icon} /></span>
  return (
    <span className={cx('art', className)} data-p={pigment(seed)}>
      {src && bad !== src
        ? <img key={src} src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} data-ok={ok === src || undefined} onLoad={() => setOk(src)} onError={() => setBad(src)} />
        : <span className="art-letter" aria-hidden>{[...seed.trim()][0]?.toUpperCase() ?? 'R'}</span>}
    </span>
  )
})

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: string; size?: number; glass?: boolean; on?: boolean }
export function IconButton({ label, icon, size = 24, glass, on, className, ...rest }: BtnProps) {
  return <button type="button" aria-label={label} title={label} aria-pressed={on} className={cx('ibtn', glass && 'glass', className)} {...rest}><Icon name={icon} size={size} /></button>
}

/** A row of choices with one lens of glass that slides to the chosen one. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  return (
    <div className="choice" role="radiogroup" aria-label={label} style={{ '--i': options.findIndex(o => o[0] === value), '--of': options.length } as CSSProperties}>
      <span className="choice-lens" aria-hidden />
      {options.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={k === value} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  )
}

export function Bars({ still }: { still?: boolean }) {
  return <span className={cx('bars', still && 'still')} aria-label="Playing"><i /><i /><i /></span>
}

export function Empty({ icon, title, children, action }: { icon: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><span className="glass empty-icon"><Icon name={icon} size={26} /></span><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>
}

export function Skeleton({ rows = 6, tiles }: { rows?: number; tiles?: boolean }) {
  return tiles
    ? <div className="shelf" aria-hidden><div className="rail">{Array.from({ length: 7 }, (_, i) => <div key={i} className="tile"><span className="art ghost" /><span className="ghost line" /><span className="ghost line short" /></div>)}</div></div>
    : <div aria-hidden>{Array.from({ length: rows }, (_, i) => <div key={i} className="row"><span className="art ghost" /><span className="row-text"><span className="ghost line" /><span className="ghost line short" /></span></div>)}</div>
}

export const outputIcon = (kind?: string) => (kind === 'bluetooth' || kind === 'wired' ? 'headphones' : kind === 'screen' ? 'screen' : kind && kind !== 'builtin' ? 'speaker' : platform === 'android' ? 'phone' : 'laptop')
/** Liked songs and device songs have no cover of their own. */
export const placeIcon = (id: string) => (id === 'raag:liked' ? 'heartOn' : id === 'raag:device' ? 'device' : id === 'raag:downloads' ? 'download' : id === 'raag:offline' ? 'check' : undefined)

/* Answers by key. `old` marks the ones that were saved before this launch and wait for a new answer. */
const cache = new Map<string, unknown>(), old = new Set<string>(), asking = new Map<string, Promise<void>>()
const long = new Map<string, number>(), written = new Set<string>()      // How many songs the saved copy has, when that is more than the first part.
const eyes = new Map<string, Set<() => void>>()
const tell = (key: string) => eyes.get(key)?.forEach(fn => fn())
const fetchers = new Map<string, () => void>()      // How to ask again, for the pages on screen.
let age = 0
const watching = new Set<() => void>()
const watchAge = (fn: () => void) => { watching.add(fn); return () => { watching.delete(fn) } }
const AWAY = 'No internet connection. This loads when you are back online.'

/* The answers that no page on screen uses go when Raag is hidden. Saved ones come back from the device at once. */
globalThis.document?.addEventListener('visibilitychange', () => { if (document.hidden) for (const key of cache.keys()) if (!eyes.get(key)?.size) for (const c of [cache, old, written]) c.delete(key) })

/** A new answer could move the page under someone's finger, so it waits until the top of the page shows. */
function atTop(fn: () => void) {
  const view = document.getElementById('scroller')
  if (!view || view.scrollTop < 40) return fn()
  const look = () => { if (view.scrollTop < 40) { view.removeEventListener('scroll', look); fn() } }
  view.addEventListener('scroll', look, { passive: true })
}

function keepPage(key: string, v: any) {
  if (v?.next && (inside(v)?.length ?? 0) < (long.get(key) ?? 0)) return
  written.add(key)
  void pages.write(key, v)
}

function ask(key: string, fetcher: () => Promise<unknown>, keep: boolean): Promise<void> {
  const same = asking.get(key)
  if (same) return same
  const born = age
  const p = fetcher().then(v => {
    if (born !== age) return
    const had = cache.get(key) as any
    const put = () => { if (born !== age) return; old.delete(key); if (had === undefined || JSON.stringify(had) !== JSON.stringify(v)) cache.set(key, v); tell(key) }
    if (had === undefined) put(); else atTop(put)
    if (shorter(v, had)) long.set(key, inside(had)!.length)
    if (keep) keepPage(key, v)
  }).finally(() => { if (asking.get(key) === p) asking.delete(key) })
  asking.set(key, p)
  return p
}

/**
 * Loads something once per key while the app is open, with a retry. A copy saved earlier shows at once, and the new answer
 * takes its place. `keep` says whether to save the new answer for the next launch.
 */
export function useRemote<T>(key: string | null, fetcher: () => Promise<T>, keep = true) {
  const [, redraw] = useState(0)
  const [error, setError] = useState<string>()
  const [round, setRound] = useState(0)
  const now = useSyncExternalStore(watchAge, () => age), gone = useAway(s => s.away)
  const latest = useRef(fetcher)
  latest.current = fetcher
  useEffect(() => {
    if (!key) return
    const see = () => redraw(n => n + 1), all = eyes.get(key) ?? new Set()
    const again = () => void ask(key, () => latest.current(), keep).catch(() => {})
    eyes.set(key, all.add(see)); fetchers.set(key, again)
    return () => { all.delete(see); if (fetchers.get(key) === again) fetchers.delete(key) }
  }, [key])
  useEffect(() => {
    if (!key || (cache.has(key) && !old.has(key))) return
    let live = true
    setError(undefined)
    const load = () => void ask(key, () => latest.current(), keep).catch(e => { if (live) setError(e.message) })
    // Data saver uses a copy from today as it is, so that has to be looked up first.
    const first = !gone && !saving()
    if (first) load()
    if (cache.has(key)) { if (!first && !gone) load(); return () => { live = false } }
    void pages.read(key).then(saved => {
      if (now !== age) return
      const recent = !!saved && Date.now() - saved.at < 86_400_000
      if (saved && !cache.has(key)) { cache.set(key, saved.value); if (first || gone || !recent) old.add(key); tell(key) }
      if (gone) { if (!saved && live) setError(AWAY) } else if (!first && !recent) load()
    })
    return () => { live = false }
  }, [key, round, now, gone])
  useEffect(() => { if (key && keep && cache.has(key) && !old.has(key) && !written.has(key)) keepPage(key, cache.get(key)) }, [key, keep])
  const data = key ? (cache.get(key) as T | undefined) : undefined
  return {
    data,
    error: data === undefined ? error : undefined,
    /** False while this is a saved copy. More of the list can only be asked for once it is not. */
    fresh: !!key && !old.has(key),
    retry: () => setRound(n => n + 1),
    /** A failed request changes what is on screen, but not the saved copy. */
    update: (v: T, save = true) => { if (key) { cache.set(key, v); tell(key); if (keep && save) keepPage(key, v) } },
  }
}
/** Shows a change to a page right away, also on its saved copy. */
export function changeRemote<T>(key: string, change: (v: T) => T) {
  if (!cache.has(key)) return
  const v = change(cache.get(key) as T)
  cache.set(key, v); tell(key); keepPage(key, v)
}
/** Something on this page was changed from Raag. YouTube Music needs a moment before it says so. */
export const askAgain = (key: string) => void setTimeout(() => { if (cache.has(key)) { old.add(key); tell(key); fetchers.get(key)?.() } }, 1200)
/** The value once it has stopped changing for a moment. */
export function useSettled(value: string, ms: number) {
  const [settled, set] = useState(value)
  useEffect(() => { const t = setTimeout(() => set(value), value ? ms : 0); return () => clearTimeout(t) }, [value, ms])
  return value ? settled : ''
}
/** After signing in or out: drop every answer, also the saved ones, and let whatever is on screen ask again. */
export const forgetRemote = () => { for (const c of [cache, old, asking, long, written]) c.clear(); void pages.clear(); age++; watching.forEach(fn => fn()) }
