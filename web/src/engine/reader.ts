/**
 * Runs only when you press "Import this playlist" on a service's own page.
 * It scrolls the playlist you have open and reads the rows on screen. Nothing else is touched.
 */
interface Row { title: string; artist: string; album?: string; duration?: number }
type Result = { status: 'reading'; count: number } | { status: 'done'; name: string; rows: Row[] } | { status: 'error'; error: string }

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const clock = (s: string) => {
  const m = [...s.matchAll(/(?:^|\s)(\d{1,3}):(\d{2})(?=\s|$)/g)].at(-1)
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined
}

interface Reader { rows: string; list?: string; name(): string; read(el: HTMLElement): Row | undefined; key(el: HTMLElement): string }

const READERS: [RegExp, Reader][] = [
  [/(^|\.)spotify\.com$/, {
    rows: '[data-testid="tracklist-row"]',
    list: '[data-testid="playlist-tracklist"], [data-testid="track-list"]',
    name: () => clean(document.querySelector('[data-testid="entityTitle"]')?.textContent),
    key: el => el.closest('[aria-rowindex]')?.getAttribute('aria-rowindex') ?? clean(el.textContent),
    read(el) {
      const title = clean(el.querySelector('[data-testid="internal-track-link"]')?.textContent)
      const artist = [...new Set([...el.querySelectorAll('a[href*="/artist/"]')].map(a => clean(a.textContent)))].join(', ')
      return title ? { title, artist, album: clean(el.querySelector('a[href*="/album/"]')?.textContent) || undefined, duration: clock(el.innerText) } : undefined
    },
  }],
  [/(^|\.)music\.apple\.com$/, {
    rows: '[data-testid="track-list-item"]',
    name: () => clean(document.querySelector('[data-testid="non-editable-product-title"], h1')?.textContent),
    key: el => (el.dataset.row ?? '') + clean(el.textContent),
    read(el) {
      const title = clean(el.querySelector('[data-testid="track-title"]')?.textContent)
      const by = clean(el.querySelector('[data-testid="track-title-by-line"], [data-testid="track-column-secondary"]')?.textContent)
      const label = el.getAttribute('aria-label') ?? ''
      if (title) return { title, artist: by || label.slice(title.length + 2), album: clean(el.querySelector('[data-testid="track-column-tertiary"]')?.textContent) || undefined, duration: clock(el.innerText) }
      const cut = label.lastIndexOf(', ')
      return cut > 0 ? { title: label.slice(0, cut), artist: label.slice(cut + 2), duration: clock(el.innerText) } : undefined
    },
  }],
  [/^music\.amazon\./, {
    rows: 'music-image-row, music-text-row',
    name: () => clean(document.querySelector('music-detail-header')?.getAttribute('headline') ?? document.querySelector('h1')?.textContent),
    key: el => `${el.getAttribute('data-key') ?? el.getAttribute('primary-href') ?? ''}|${el.getAttribute('primary-text')}`,
    read(el) {
      const title = clean(el.getAttribute('primary-text'))
      return title ? { title, artist: clean(el.getAttribute('secondary-text-1') ?? el.getAttribute('secondary-text')), album: clean(el.getAttribute('secondary-text-2')) || undefined, duration: clock(el.innerText ?? '') } : undefined
    },
  }],
]

function scrollerOf(el: Element): Element {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 40 && /auto|scroll|overlay/.test(getComputedStyle(p).overflowY)) return p
  }
  return document.scrollingElement ?? document.documentElement
}

async function run(set: (r: Result) => void) {
  const reader = READERS.find(([host]) => host.test(location.hostname))?.[1]
  if (!reader) return set({ status: 'error', error: 'Open a playlist on this service first.' })
  const visible = () => [...(document.querySelector(reader.list ?? 'body') ?? document).querySelectorAll<HTMLElement>(reader.rows)]
  const first = visible()[0]
  if (!first) return set({ status: 'error', error: 'No songs on this page. Open a playlist, then import it.' })
  const box = scrollerOf(first), start = box.scrollTop
  const found = new Map<string, Row>()
  const take = () => { for (const el of visible()) { const k = reader.key(el); if (!found.has(k)) { const r = reader.read(el); if (r) found.set(k, r) } } }
  box.scrollTop = 0
  await new Promise(r => setTimeout(r, 300))
  const deadline = Date.now() + 120_000
  for (let idle = 0; idle < 5 && Date.now() < deadline;) {
    const before = found.size, top = box.scrollTop
    take()
    set({ status: 'reading', count: found.size })
    box.scrollTop = top + Math.max(200, box.clientHeight * 0.7)
    await new Promise(r => setTimeout(r, 260))
    idle = found.size === before && Math.abs(box.scrollTop - top) < 2 ? idle + 1 : 0
  }
  take()
  box.scrollTop = start
  set({ status: 'done', name: reader.name() || document.title, rows: [...found.values()] })
}

const w = window as unknown as { __raagRead?: Result }
if (w.__raagRead?.status !== 'reading') {
  w.__raagRead = { status: 'reading', count: 0 }
  run(r => { w.__raagRead = r }).catch(e => { w.__raagRead = { status: 'error', error: String(e?.message ?? e) } })
}
