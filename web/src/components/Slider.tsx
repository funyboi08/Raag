import { useEffect, useRef } from 'react'

interface Props {
  label: string
  /** Current value, 0 to 1. Read on every tick, so it never re-renders React. */
  read(): number
  subscribe?(fn: () => void): () => void
  onChange(value: number, done: boolean): void
  /** The system took the finger away. Nothing was chosen. */
  onCancel?(): void
  text?(value: number): string
  disabled?: boolean
}

export function Slider({ label, read, subscribe, onChange, onCancel, text, disabled }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const held = useRef(false)
  const draw = (v: number) => {
    const node = el.current
    if (!node) return
    const p = Math.min(1, Math.max(0, v || 0))
    node.style.setProperty('--p', String(p))
    const now = String(Math.round(p * 100))
    if (node.getAttribute('aria-valuenow') !== now) { node.setAttribute('aria-valuenow', now); if (text) node.setAttribute('aria-valuetext', text(p)) }
  }
  useEffect(() => { const paint = () => { if (!held.current) draw(read()) }; paint(); return subscribe?.(paint) })
  const at = (x: number) => { const r = el.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)) }
  const nudge = (d: number) => { const v = Math.min(1, Math.max(0, read() + d)); draw(v); onChange(v, true) }
  return (
    <div
      ref={el} className="slider" role="slider" tabIndex={disabled ? -1 : 0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-disabled={disabled || undefined}
      onPointerDown={e => { if (disabled || e.button) return; e.stopPropagation(); held.current = true; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.dataset.held = ''; const v = at(e.clientX); draw(v); onChange(v, false) }}
      onPointerMove={e => { if (!held.current) return; const v = at(e.clientX); draw(v); onChange(v, false) }}
      onPointerUp={e => { if (!held.current) return; held.current = false; delete e.currentTarget.dataset.held; onChange(at(e.clientX), true) }}
      onPointerCancel={e => { held.current = false; delete e.currentTarget.dataset.held; draw(read()); onCancel?.() }}
      onKeyDown={e => { const d = { ArrowRight: 0.02, ArrowUp: 0.02, ArrowLeft: -0.02, ArrowDown: -0.02 }[e.key]; if (d && !disabled) { e.preventDefault(); e.stopPropagation(); nudge(d) } }}
    ><span className="slider-fill" /><span className="slider-thumb" /></div>
  )
}
