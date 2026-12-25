import { memo, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { pigment, sizedArt } from '../lib/art'
import { saving } from '../store/settings'
import { Icon } from './Icon'

export const cx = (...names: (string | false | undefined | null)[]) => names.filter(Boolean).join(' ')

export const Art = memo(function Art({ url, seed, px, className, eager, icon }: { url?: string; seed: string; px: number; className?: string; eager?: boolean; icon?: string }) {
  const [ok, setOk] = useState<string>(), [bad, setBad] = useState<string>()      // The address that loaded or failed.
  const src = sizedArt(url, Math.round(px * (saving() ? 1 : Math.min(2, window.devicePixelRatio || 1))))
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

/** Liked songs and device songs have no cover of their own. */
export const placeIcon = (id: string) => (id === 'raag:liked' ? 'heartOn' : id === 'raag:device' ? 'device' : id === 'raag:downloads' ? 'download' : undefined)

/** Loads something once per key, with a retry. Keeps the last answer for each key while the app is open. */
const cache = new Map<string, unknown>()
let age = 0
const watching = new Set<() => void>()
const watchAge = (fn: () => void) => { watching.add(fn); return () => { watching.delete(fn) } }
export function useRemote<T>(key: string | null, fetcher: () => Promise<T>) {
  const [, redraw] = useState(0)
  const [error, setError] = useState<string>()
  const [round, setRound] = useState(0)
  const now = useSyncExternalStore(watchAge, () => age)
  const latest = useRef(fetcher)
  latest.current = fetcher
  useEffect(() => {
    if (!key || cache.has(key)) return
    let live = true
    setError(undefined)
    latest.current().then(v => { cache.set(key, v); if (live) redraw(n => n + 1) }, e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [key, round, now])
  return {
    data: key ? (cache.get(key) as T | undefined) : undefined,
    error,
    retry: () => setRound(n => n + 1),
    update: (v: T) => { if (key) { cache.set(key, v); redraw(n => n + 1) } },
  }
}
/** After signing in or out: drop every answer, and let whatever is on screen ask again. */
export const forgetRemote = () => { cache.clear(); age++; watching.forEach(fn => fn()) }
