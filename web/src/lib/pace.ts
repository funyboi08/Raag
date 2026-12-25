const KEY = 'raag.pace', WEEK = 7 * 86_400_000, BATCH = 90

/** Are these scrolling frames well behind what this screen manages at rest? A phone held to 30 a second by its battery saver is not slow. */
export function tooSlow(frames: number[], rest: number) {
  const mean = frames.reduce((a, b) => a + b, 0) / frames.length
  return mean > Math.max(rest, 16.7) * 1.35
}

const frame = () => new Promise<number>(r => requestAnimationFrame(r))
/** Glass with or without the blur behind it. */
export const setPace = (plain: boolean) => { document.documentElement.toggleAttribute('data-plain', plain) }

/**
 * Blurring what is behind the glass is the one effect that can hold back a modest phone. Watch real
 * scrolling, and if two batches in a row are slow, drop the blur and keep the rest of the glass.
 * It is remembered for a week, then tried again. Returns a way to stop watching.
 */
export function keepPace(scroller: HTMLElement): () => void {
  try { if (Date.now() - Number(localStorage.getItem(KEY) ?? 0) < WEEK) { setPace(true); return () => {} } } catch { /* No storage: measure each time. */ }
  let on = true, seen: number[] = [], slow = 0, until = 0, running = false, rest = 0
  const stop = () => { on = false; scroller.removeEventListener('scroll', moved) }
  const sample = async () => {
    running = true
    let then = await frame()
    while (on && performance.now() < until) {
      const t = await frame()
      if (t - then < 250) seen.push(t - then)
      then = t
      if (seen.length < BATCH) continue
      slow = tooSlow(seen, rest) ? slow + 1 : 0
      seen = []
      if (slow < 2) continue
      stop()
      try { localStorage.setItem(KEY, String(Date.now())) } catch { /* Then it is measured again next time. */ }
      return setPace(true)
    }
    running = false
  }
  const moved = () => { until = performance.now() + 120; if (!running && rest) void sample() }
  scroller.addEventListener('scroll', moved, { passive: true })
  void (async () => {
    await new Promise(r => setTimeout(r, 4000))   // Starting up is busy and says nothing about scrolling.
    const idle: number[] = []
    let last = await frame()
    while (on && idle.length < 24) { const t = await frame(); idle.push(t - last); last = t }
    rest = idle.sort((a, b) => a - b)[12] ?? 16.7
  })()
  return stop
}
