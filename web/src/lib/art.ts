import { hash } from './text'

/** Asks Google's and Apple's image servers for the size we will draw, not the original. */
export function sizedArt(url: string | undefined, px: number): string | undefined {
  if (!url) return undefined
  if (/googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=(?:w\d+-h\d+|s\d+)[^/]*$/, '') + `=w${px}-h${px}-l90-rj`
  // A file on this phone: Raag makes its cover, so ask for one of three sizes.
  if (url.includes('//appassets.androidplatform.net/device-art/')) return url.replace(/device-art\/(?:\d+\/)?/, `device-art/${px <= 112 ? 112 : px <= 360 ? 360 : 600}/`)
  if (/mzstatic\.com/.test(url)) return url.replace(/\/\d+x\d+bb\./, `/${px}x${px}bb.`)
  return url
}

/** Stand-in covers come in four tones from the palette (`--p0` to `--p3` in app.css). Songs keep theirs. */
export const pigment = (seed: string) => parseInt(hash(seed).slice(-6), 36) % 4
const TONES: [number, number, number][] = [[96, 82, 128], [150, 108, 58], [66, 78, 112], [128, 104, 96]]

const tints = new Map<string, string>()

/** The cover's main colour, kept deep. The player mixes it into the theme's own background. Returns "r g b". */
export async function artTint(url: string | undefined, seed: string, drawn = (u?: string) => u): Promise<string> {
  const key = url ?? seed
  const known = tints.get(key)
  if (known) return known
  let rgb = TONES[pigment(seed)]
  if (url) {
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      const small = sizedArt(url, 60)!
      img.src = small === url ? url : drawn(small)!
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = 20
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(img, 0, 0, 20, 20)
      rgb = dominant(g.getImageData(0, 0, 20, 20).data)
    } catch { /* No cross-origin access to this cover: keep the seeded pigment. */ }
  }
  const out = darken(rgb).join(' ')
  tints.set(key, out)
  return out
}

function dominant(d: Uint8ClampedArray): [number, number, number] {
  const bins = new Map<number, [number, number, number, number]>()
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2]
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    const weight = 0.15 + (max - min) / 255 + (max > 24 && max < 245 ? 0.1 : 0)
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
    const e = bins.get(key) ?? [0, 0, 0, 0]
    e[0] += r * weight; e[1] += g * weight; e[2] += b * weight; e[3] += weight
    bins.set(key, e)
  }
  // Prefer a clear colour with some presence. Yellow and orange go muddy once darkened, so they need more of the cover to win.
  const appeal = ([r, g, b, w]: number[]) => {
    const [x, y, z] = [r / w, g / w, b / w], max = Math.max(x, y, z), min = Math.min(x, y, z), clear = max ? (max - min) / max : 0
    const muddy = max === x && y - z > (x - z) * 0.42 && clear > 0.25
    return Math.sqrt(w) * (0.25 + clear) * (muddy ? 0.45 : 1)
  }
  const top = [...bins.values()].sort((a, b) => appeal(b) - appeal(a))[0]
  return [top[0] / top[3], top[1] / top[3], top[2] / top[3]]
}

function darken([r, g, b]: [number, number, number]): number[] {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const k = luma > 78 ? 78 / luma : 1
  return [r, g, b].map(v => Math.round(v * k))
}

/** One cover for this tile that no other tile shows yet, or the first one if they are all taken. */
export function choose(covers: string[], taken: Set<string>) { return covers.find(c => !taken.has(c)) ?? covers[0] }
