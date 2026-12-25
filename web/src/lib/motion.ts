/**
 * Movement with weight. What you drag stays under your finger; when you let go it settles like a spring that
 * keeps the finger's speed. The settling is handed to the compositor whole, so it stays smooth while the page is busy.
 */
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Positions of a spring every 1/60 s, from `from` to `to`, starting at `speed` pixels a millisecond. */
export function spring(from: number, to: number, speed = 0, response = 0.38, damping = 0.88): number[] {
  const gap = to - from, w = (2 * Math.PI) / response, wd = w * Math.sqrt(1 - damping * damping)
  const swing = (damping * w * gap - speed * 1000) / wd, reach = Math.abs(gap) + Math.abs(swing)
  const out: number[] = []
  for (let i = 0; i <= 72; i++) {
    const t = i / 60, fade = Math.exp(-damping * w * t)
    out.push(to - fade * (gap * Math.cos(wd * t) + swing * Math.sin(wd * t)))
    if (reach * fade < 0.4) break
  }
  out[out.length - 1] = to
  return out
}

/** Past its end, a thing gives a little and pulls back. */
export const stretch = (over: number, room = 320) => (over * room * 0.55) / (room + 0.55 * Math.abs(over))

/** One element that moves along one axis. At rest it carries no inline position, so its stylesheet stays in charge. */
export class Slide {
  private motion?: Animation
  private held = false
  constructor(readonly el: HTMLElement, private axis: 'x' | 'y') {}
  private at(v: number) { return this.axis === 'x' ? `translateX(${v}px)` : `translateY(${v}px)` }
  get now() { const m = new DOMMatrixReadOnly(getComputedStyle(this.el).transform); return this.axis === 'x' ? m.m41 : m.m42 }
  get busy() { return this.held || !!this.motion }
  /** Puts it exactly here, stopping any movement. */
  set(v: number) { this.motion?.cancel(); this.motion = undefined; this.held = true; this.el.style.transform = this.at(v) }
  /** Catches it wherever it is. */
  hold() { const v = this.now; this.set(v); return v }
  rest() { this.motion?.cancel(); this.motion = undefined; this.held = false; this.el.style.transform = '' }
  /** Settles at `to`. Resolves false if something else took over first. */
  async to(to: number, speed = 0, from = this.now): Promise<boolean> {
    this.motion?.cancel()
    this.held = true
    this.el.style.transform = this.at(to)
    if (Math.abs(to - from) < 0.5 || calm()) { this.motion = undefined; return true }
    const path = spring(from, to, speed)
    const m = this.motion = this.el.animate(path.map(v => ({ transform: this.at(v) })), { duration: ((path.length - 1) / 60) * 1000, easing: 'linear' })
    try { await m.finished } catch { return false }
    if (this.motion !== m) return false
    this.motion = undefined
    return true
  }
}

export type Way = 'up' | 'down' | 'left' | 'right'
interface Hand {
  /** Asked once, when the direction is clear. Say no and the page scrolls or clicks as usual. */
  claim(way: Way, target: Element, touch: boolean): boolean
  move(dx: number, dy: number): void
  /** Speeds are in pixels a millisecond. */
  end(vx: number, vy: number, dx: number, dy: number): void
}

let owner: Hand | null = null

/** Follows one finger, or a mouse held down. When two of these are nested, the inner one is asked first. */
export function draggable(el: HTMLElement, hand: Hand): () => void {
  let from: { x: number; y: number; target: Element; touch: boolean } | null = null, mine = false
  let trail: { x: number; y: number; t: number }[] = []
  const down = (x: number, y: number, target: Element, touch: boolean) => { from = { x, y, target, touch }; mine = false; trail = []; owner = null }
  const note = (x: number, y: number, t: number) => { trail.push({ x, y, t }); while (trail.length > 2 && t - trail[0].t > 90) trail.shift() }
  const move = (x: number, y: number, e: Event) => {
    if (!from) return
    if (!mine) {
      if (owner) return void (from = null)
      const dx = x - from.x, dy = y - from.y, far = Math.max(Math.abs(dx), Math.abs(dy))
      if (far < (from.touch ? 2 : 6)) return
      const way: Way = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
      if (!hand.claim(way, from.target, from.touch)) return void (from = null)
      mine = true; owner = hand
      from.x += Math.max(-12, Math.min(12, dx)); from.y += Math.max(-12, Math.min(12, dy))      // Take up the slack, so nothing jumps.
    }
    if (e.cancelable) e.preventDefault()
    note(x, y, e.timeStamp)
    hand.move(x - from.x, y - from.y)
  }
  /** `at` is where it was let go. A quick flick can travel most of its way after the last move that was reported. */
  const up = (t: number, at?: { clientX: number; clientY: number }) => {
    if (from && mine) {
      if (at) note(at.clientX, at.clientY, t)
      const a = trail[0], b = trail[trail.length - 1], dt = at ? b.t - a.t : 0
      hand.end(dt ? (b.x - a.x) / dt : 0, dt ? (b.y - a.y) / dt : 0, b.x - from.x, b.y - from.y)
    }
    from = null; owner = null
  }
  const ts = (e: TouchEvent) => { if (e.touches.length === 1) down(e.touches[0].clientX, e.touches[0].clientY, e.target as Element, true); else if (from) up(e.timeStamp) }
  const tm = (e: TouchEvent) => move(e.touches[0].clientX, e.touches[0].clientY, e)
  const te = (e: TouchEvent) => up(e.timeStamp, e.type === 'touchend' ? e.changedTouches[0] : undefined)
  const pm = (e: PointerEvent) => move(e.clientX, e.clientY, e)
  const pu = (e: PointerEvent) => {
    removeEventListener('pointermove', pm); removeEventListener('pointerup', pu); removeEventListener('pointercancel', pu)
    if (mine) { const stop = (c: Event) => { c.stopPropagation(); c.preventDefault() }; addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => removeEventListener('click', stop, true)) }
    up(e.timeStamp, e.type === 'pointerup' ? e : undefined)
  }
  const pd = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || e.button) return
    down(e.clientX, e.clientY, e.target as Element, false)
    addEventListener('pointermove', pm); addEventListener('pointerup', pu); addEventListener('pointercancel', pu)
  }
  el.addEventListener('touchstart', ts, { passive: true })
  el.addEventListener('touchmove', tm, { passive: false })
  el.addEventListener('touchend', te); el.addEventListener('touchcancel', te)
  el.addEventListener('pointerdown', pd)
  return () => {
    el.removeEventListener('touchstart', ts); el.removeEventListener('touchmove', tm); el.removeEventListener('touchend', te); el.removeEventListener('touchcancel', te)
    el.removeEventListener('pointerdown', pd); removeEventListener('pointermove', pm); removeEventListener('pointerup', pu); removeEventListener('pointercancel', pu)
  }
}

/** Where a thing let go at this speed is heading: decides which way it settles. */
export const heading = (at: number, speed: number) => at + speed * 180

export const phone = () => innerWidth < 760
