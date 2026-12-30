import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { platform, ytm } from '../lib/bridge'
import { isLive, sourceOf } from '../lib/free'
import { clockText, plural } from '../lib/text'
import { artTint } from '../lib/art'
import { drawn } from '../lib/cover'
import { draggable, heading, phone, Slide, stretch } from '../lib/motion'
import { useLibrary } from '../store/library'
import { clock, cycleRepeat, dropFromQueue, hold, jump, next, onTick, previous, seek, setVolume, showAd, timeShown, toggle, toggleShuffle, useCurrent, usePlayer } from '../store/player'
import { useLink, useOutputs } from '../store/link'
import { useUI, type Tab } from '../store/ui'
import { Art, Bars, cx, IconButton, outputIcon, useRemote } from './bits'
import { Icon } from './Icon'
import { CardRow } from './lists'
import { Slider } from './Slider'

const TABS: { tab: Tab; icon: string; label: string }[] = [
  { tab: 'home', icon: 'home', label: 'Home' },
  { tab: 'search', icon: 'search', label: 'Search' },
  { tab: 'library', icon: 'library', label: 'Library' },
  { tab: 'create', icon: 'plus', label: 'Add music' },
]

const useTab = () => useUI(s => s.stack[0].route.name as Tab)

export function TabBar() {
  const now = useTab(), go = useUI(s => s.tab)
  return (
    <nav className="tabbar glass blur" aria-label="Main" style={{ '--i': TABS.findIndex(t => t.tab === now) } as CSSProperties}>
      <span className="tab-lens" aria-hidden />
      {TABS.map(t => <button key={t.tab} type="button" aria-label={t.label} aria-current={t.tab === now ? 'page' : undefined} onClick={() => go(t.tab)}><Icon name={t.icon} size={27} /></button>)}
    </nav>
  )
}

export function SideBar() {
  const now = useTab(), go = useUI(s => s.tab), here = useUI(s => s.stack[s.stack.length - 1].route.name)
  const playlists = useLibrary(s => s.playlists), liked = useLibrary(s => s.liked.length), device = useLibrary(s => s.device.length)
  return (
    <aside className="sidebar glass">
      <div className="brand"><img src="./icon.svg" alt="" width={30} height={30} /><span>raag<i>.</i></span></div>
      <nav aria-label="Main">
        {TABS.map(t => <button key={t.tab} type="button" className="side-link" title={t.label} aria-label={t.label} aria-current={t.tab === now && here !== 'settings' ? 'page' : undefined} onClick={() => go(t.tab)}><Icon name={t.icon} size={22} /><span>{t.label}</span></button>)}
      </nav>
      <div className="side-list">
        <CardRow card={{ kind: 'playlist', id: 'raag:liked', title: 'Liked songs', subtitle: plural(liked, 'song') }} />
        {device > 0 && <CardRow card={{ kind: 'playlist', id: 'raag:device', title: 'On this device', subtitle: plural(device, 'song') }} />}
        {playlists.map(p => <CardRow key={p.id} card={{ kind: 'playlist', id: 'raag:' + p.id, title: p.name, subtitle: plural(p.tracks.length, 'song'), art: p.art ?? p.tracks[0]?.art }} />)}
      </div>
      <button type="button" className="side-link" title="Settings" aria-label="Settings" aria-current={here === 'settings' ? 'page' : undefined} onClick={() => { if (here !== 'settings') useUI.getState().go({ name: 'settings' }) }}><Icon name="settings" size={22} /><span>Settings</span></button>
    </aside>
  )
}

function useTint() {
  const track = useCurrent()
  const [tint, setTint] = useState('72 66 92')
  useEffect(() => { let live = true; if (track) void artTint(track.art, track.title, drawn).then(t => { if (live) setTint(t) }); return () => { live = false } }, [track?.art, track?.title])
  return tint
}

function Times() {
  const a = useRef<HTMLSpanElement>(null), b = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const put = (el: HTMLElement | null, text: string) => { if (el && el.textContent !== text) el.textContent = text }
    const paint = () => { put(a.current, clockText(timeShown())); put(b.current, clockText(clock.of)) }
    paint()
    return onTick(paint)
  }, [])
  return <div className="times"><span ref={a} /><span ref={b} /></div>
}

function Seek() {
  const ad = usePlayer(s => s.ad)
  useEffect(() => () => hold(), [])
  return <Slider label="Position" disabled={ad} read={() => (clock.of ? clock.at / clock.of : 0)} subscribe={onTick} text={v => clockText(v * clock.of)} onChange={(v, done) => { if (done) seek(v * clock.of); hold(done ? undefined : v) }} onCancel={hold} />
}

/** How far the song is, drawn along the foot of the small player. */
function Thread() {
  const el = useRef<HTMLElement>(null)
  useEffect(() => { const paint = () => { if (el.current) el.current.style.transform = `scaleX(${clock.of ? Math.min(1, clock.at / clock.of) : 0})` }; paint(); return onTick(paint) }, [])
  return <span className="thread" aria-hidden><i ref={el} /></span>
}

const useSlow = () => usePlayer(s => s.slow && s.status === 'loading')

function PlayButton({ size, className }: { size: number; className?: string }) {
  const status = usePlayer(s => s.status), on = status === 'playing' || status === 'loading'
  return <button type="button" className={cx('play', className, status === 'loading' && 'busy')} aria-label={on ? 'Pause' : 'Play'} onClick={e => { e.stopPropagation(); toggle() }}><Icon name={on ? 'pause' : 'play'} size={size} /></button>
}

function LikeButton({ glass }: { glass?: boolean }) {
  const track = useCurrent(), liked = useLibrary(s => !!track && s.liked.some(t => t.id === track.id))
  if (!track) return null
  return <IconButton glass={glass} className={cx(liked && 'lit')} label={liked ? 'Remove from liked songs' : 'Add to liked songs'} icon={liked ? 'heartOn' : 'heart'} size={20} on={liked} onClick={e => { e.stopPropagation(); useUI.getState().say(useLibrary.getState().like(track) ? 'Added to liked songs' : 'Removed from liked songs') }} />
}

/* The big player rises out of the small one, so both hands meet here: where a finger let go, and how fast. */
let stage: Slide | undefined
let letGo = 0
const covered = (on: boolean) => {
  const app = document.querySelector('.app')
  app?.toggleAttribute('data-covered', on)
  // On Android the page stays painted under the player, so it also has to be out of reach for TalkBack and keyboards.
  if (platform === 'android') app?.querySelectorAll<HTMLElement>(':scope > :is(.dock, #scroller, .sidebar)').forEach(e => { e.inert = on })
}
/** Shows the big player while a finger or a spring is moving it. */
const lift = (el: HTMLElement) => { el.dataset.moving = ''; covered(false) }

export function MiniPlayer() {
  const track = useCurrent(), tint = useTint(), ad = usePlayer(s => s.ad), slow = useSlow(), volume = usePlayer(s => s.volume)
  const el = useRef<HTMLElement>(null), open = () => useUI.getState().set({ full: true })
  const has = !!track
  useEffect(() => {
    if (!has) return
    let way = '', height = 0, song: Slide
    return draggable(el.current!, {
      claim(to, target, touch) {
        if (target.closest('.slider') || to === 'down' || (!touch && !phone())) return false
        way = to === 'up' ? 'open' : 'song'
        if (way === 'open') { if (!stage) return false; height = stage.el.offsetHeight; lift(stage.el); stage.set(height) }
        else { song = new Slide(el.current!.querySelector<HTMLElement>('.mini-song')!, 'x'); song.hold() }
        return true
      },
      move(dx, dy) { if (way === 'open') stage!.set(Math.max(0, height + dy)); else { song.set(dx * 0.72); song.el.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / 300)) } },
      end(vx, vy, dx, dy) {
        if (way === 'open') {
          letGo = vy
          if (heading(height + dy, vy) < height * 0.72) return open()
          return void stage!.to(height, vy).then(ok => { if (ok) { delete stage!.el.dataset.moving; stage!.rest() } })
        }
        const go = Math.abs(heading(dx, vx)) > 90 ? Math.sign(dx) : 0
        song.el.style.opacity = ''
        if (!go) return void song.to(0, vx).then(ok => { if (ok) song.rest() })
        // The old song leaves the way it was pushed, and the new one follows it in.
        song.el.animate([{ opacity: 0.4 }, { opacity: 0 }, { opacity: 1 }], { duration: 300 })
        void song.to(go * 150, vx).then(() => { if (go < 0) void next(); else previous(true); return song.to(0, 0, go * -70) }).then(ok => { if (ok) song.rest() })
      },
    })
  }, [has])
  if (!track) return null
  return (
    <section ref={el} className="mini glass blur" style={{ '--tint': tint } as CSSProperties} aria-label="Now playing">
      <button type="button" className="mini-open" onClick={open} aria-label={`Open player: ${track.title} by ${track.artist}, from ${sourceOf(track).name}`}>
        <span className="mini-song">
          <Art url={track.art} seed={track.title} px={56} eager />
          <span className="row-text"><span className="row-title">{track.title}</span><span className="mini-sub"><span className="row-sub">{ad ? 'Ad playing on YouTube Music' : slow ? `Waiting for ${sourceOf(track).name}` : track.artist}</span>{!ad && !slow && <span className="source">{sourceOf(track).short}</span>}</span></span>
        </span>
      </button>
      <div className="mini-mid">
        <div className="mini-buttons">
          <Shuffle size={19} />
          <IconButton label="Previous" icon="previous" size={20} onClick={() => previous()} />
          <PlayButton size={20} className="accent" />
          <IconButton label="Next" icon="next" size={20} onClick={() => next()} />
          <Repeat />
        </div>
        <div className="mini-seek">{isLive(track) ? <p className="live">Live</p> : <><Seek /><Times /></>}</div>
      </div>
      <div className="mini-end">
        <LikeButton />
        <IconButton label="Lyrics and queue" icon="queue" size={20} onClick={open} />
        <PlaysOn small />
        <Icon name="volume" size={18} /><Slider label="Volume" read={() => volume} onChange={setVolume} />
      </div>
      <div className="mini-small"><LikeButton /><PlayButton size={24} className="bare" /></div>
      <Thread />
    </section>
  )
}

/** Where the music comes out, by name. It opens the list of devices. */
function PlaysOn({ small }: { small?: boolean }) {
  const list = useOutputs(s => s.list), together = useLink(useShallow(s => s.together.map(id => s.list.find(d => d.id === id)?.name).filter(Boolean)))
  const on = list.filter(o => o.on), open = () => useUI.getState().set({ sheet: { name: 'devices' } })
  const away = on.some(o => o.kind !== 'builtin') || together.length > 0
  const name = [on.length > 1 ? `${on.length} devices` : on[0]?.name ?? 'Devices', ...together].join(' and ')
  if (small) return <IconButton label={`Devices: ${name}`} icon={on.length > 1 ? 'speaker' : outputIcon(on[0]?.kind)} size={20} on={away || undefined} onClick={open} />
  return <button type="button" className={cx('plays-on', away && 'lit')} aria-label={`Devices: ${name}`} onClick={open}><Icon name={on.length > 1 ? 'speaker' : outputIcon(on[0]?.kind)} size={17} /><span>{name}</span></button>
}

function Shuffle({ size }: { size: number }) {
  return <IconButton label="Shuffle" icon="shuffle" size={size} on={usePlayer(s => s.shuffle)} onClick={toggleShuffle} />
}

function Repeat() {
  const repeat = usePlayer(s => s.repeat)
  return <IconButton label={{ off: 'Repeat', all: 'Repeating the queue', one: 'Repeating this song' }[repeat]} icon={repeat === 'one' ? 'repeatOne' : 'repeat'} size={19} on={repeat !== 'off'} onClick={cycleRepeat} />
}

function Lyrics() {
  const track = useCurrent()
  const { data, error, retry } = useRemote(track?.videoId ? 'lyrics:' + track.videoId : null, () => ytm<{ text: string; source: string } | null>('lyrics', { videoId: track!.videoId }))
  if (!track?.videoId) return <p className="quiet">Lyrics come from YouTube Music, so {track?.free ? 'free music' : 'songs from this device'} {track?.free ? 'has' : 'have'} none.</p>
  if (error) return <p className="quiet">{error} <button className="text-btn" onClick={retry}>Try again</button></p>
  if (data === undefined) return <p className="quiet">Loading lyrics</p>
  if (!data) return <p className="quiet">YouTube Music has no lyrics for this song.</p>
  return <div className="lyrics"><p>{data.text}</p><small>{data.source}</small></div>
}

function UpNext() {
  const queue = usePlayer(s => s.queue), index = usePlayer(s => s.index), auto = usePlayer(s => s.auto), playing = usePlayer(s => s.status === 'playing')
  const from = Math.max(0, index)
  return (
    <div className="upnext">
      {queue.slice(from, from + 60).map((t, i) => (
        <div key={from + i + t.id} className={cx('row', !i && 'here')}>
          <button type="button" className="row-main" onClick={() => (i ? jump(from + i) : toggle())}>
            <Art url={t.art} seed={t.title} px={44} />
            <span className="row-text"><span className="row-title">{t.title}</span><span className="row-sub">{t.artist}</span>{i > 0 && auto[t.id] && <span className="row-why">{auto[t.id]}</span>}</span>
            {!i && <Bars still={!playing} />}
          </button>
          {i > 0 && <IconButton label={`Remove ${t.title} from queue`} icon="close" size={18} onClick={() => dropFromQueue(from + i)} />}
        </div>
      ))}
    </div>
  )
}

/** This cover with its neighbours beside it, so a swipe shows the song it is going to. */
let coverSpeed = 0
function Covers({ slide }: { slide: React.RefObject<Slide | undefined> }) {
  const [queue, index] = usePlayer(useShallow(s => [s.queue, s.index]))
  const el = useRef<HTMLDivElement>(null), was = useRef(index)
  useLayoutEffect(() => {
    const s = (slide.current ??= new Slide(el.current!, 'x')), step = el.current!.offsetWidth + GAP, before = was.current
    was.current = index
    if (index === before) return
    if (Math.abs(index - before) !== 1 || !useUI.getState().full) return s.rest()
    const speed = coverSpeed
    coverSpeed = 0
    void s.to(-index * step, speed, s.busy ? s.now : -before * step).then(ok => { if (ok) s.rest() })
  }, [index])
  return (
    <div className="covers">
      <div ref={el} className="cover-strip" style={{ '--at': index } as CSSProperties}>
        {[index - 1, index, index + 1].map(i => queue[i] && <div key={i} className="cover-slot" style={{ '--at': i } as CSSProperties} aria-hidden={i !== index}><Art url={queue[i].art} seed={queue[i].title} px={520} className="cover" eager /></div>)}
      </div>
    </div>
  )
}
const GAP = 28

/** The cover's colour behind the player. A new song's colour fades in over the last one. */
function Wash({ tint }: { tint: string }) {
  const [pair, setPair] = useState(['', tint])
  if (pair[1] !== tint) setPair([pair[1], tint])
  return <>{pair.map(t => t && <div key={t} className="wash" style={{ '--tint': t } as CSSProperties} aria-hidden />)}</>
}

/** Lyrics and Up next side by side: swipe between them, or press their names. */
function Panel({ ready, onPick, pager }: { ready: boolean; onPick(): boolean; pager: React.RefObject<HTMLDivElement | null> }) {
  const [side, setSide] = useState(0), tabs = useRef<HTMLDivElement>(null)
  /** The mark under the names moves with the page, not after it. */
  const follow = () => {
    const p = pager.current, t = tabs.current
    if (!p || !t || !p.clientWidth) return
    const at = Math.min(1, Math.max(0, p.scrollLeft / p.clientWidth)), [a, b] = t.children as unknown as HTMLElement[], mark = t.lastElementChild as HTMLElement
    mark.style.transform = `translateX(${a.offsetLeft + (b.offsetLeft - a.offsetLeft) * at}px) scaleX(${(a.offsetWidth + (b.offsetWidth - a.offsetWidth) * at) / 100})`
    setSide(Math.round(at))
  }
  useLayoutEffect(() => { follow(); const w = new ResizeObserver(follow); w.observe(tabs.current!); w.observe(pager.current!); return () => w.disconnect() }, [])
  const pick = (i: number) => { const raised = onPick(), p = pager.current!; p.scrollTo({ left: i * p.clientWidth, behavior: raised ? 'smooth' : 'instant' }) }
  return (
    <>
      <div ref={tabs} className="panel-tabs" role="tablist">
        <button role="tab" aria-selected={side === 0} onClick={() => pick(0)}>Lyrics</button>
        <button role="tab" aria-selected={side === 1} onClick={() => pick(1)}>Up next</button>
        <i aria-hidden />
      </div>
      <div ref={pager} className="pager" onScroll={follow}>
        <div className="pane" role="tabpanel" aria-label="Lyrics">{ready && <Lyrics />}</div>
        <div className="pane" role="tabpanel" aria-label="Up next">{ready && <UpNext />}</div>
      </div>
    </>
  )
}

export function NowPlaying() {
  const track = useCurrent(), open = useUI(s => s.full), tint = useTint(), ad = usePlayer(s => s.ad), slow = useSlow(), sleep = usePlayer(s => s.sleep)
  const [raised, setRaised] = useState(false), [ready, setReady] = useState(false)
  const el = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), pager = useRef<HTMLDivElement>(null)
  const drawer = useRef<Slide>(undefined), covers = useRef<Slide>(undefined), panelSpeed = useRef(0)
  const has = !!track, state = useRef({ open, raised })
  const was = useRef(open), wasRaised = useRef(raised)
  state.current = { open, raised }

  // Rise and fall. Whatever moved it last, it carries on from there.
  useLayoutEffect(() => {
    if (!has) return
    stage = new Slide(el.current!, 'y')
    drawer.current = new Slide(panel.current!, 'y')
    covered(state.current.open)
    return () => { stage = undefined; covered(false) }
  }, [has])
  useLayoutEffect(() => {
    if (!has || open === was.current) return
    was.current = open
    const s = stage!, height = s.el.offsetHeight, from = s.busy ? s.now : open ? height : 0, speed = letGo
    letGo = 0
    lift(s.el)
    void s.to(open ? 0 : height, speed, from).then(ok => {
      if (!ok) return
      delete s.el.dataset.moving
      s.rest()
      covered(open)
      if (open) setReady(true); else { setRaised(false); setReady(false) }
    })
  }, [open, has])
  useLayoutEffect(() => {
    if (!has || raised === wasRaised.current) return
    wasRaised.current = raised
    const d = drawer.current!, low = lowered(d.el), from = d.busy ? d.now : raised ? low : 0, speed = panelSpeed.current
    panelSpeed.current = 0
    if (!phone() || !state.current.open) return d.rest()
    void d.to(raised ? 0 : low, speed, from).then(ok => { if (ok) { delete d.el.dataset.lift; d.rest() } })
  }, [raised, has])

  useEffect(() => {
    if (!has) return
    let way = '', from = 0, room = 0
    const off = draggable(el.current!, {
      claim(to, target, touch) {
        const small = phone(), up = state.current.raised, inPanel = !!target.closest('.full-panel')
        if (target.closest('.slider') || (!small && inPanel) || (!small && !touch)) return false
        const sideways = to === 'left' || to === 'right'
        way = ''
        if (sideways) { if (!inPanel && !up) way = 'song' }
        else if (small && up) { if (!target.closest('.pager') || (to === 'down' && (target.closest('.pane')?.scrollTop ?? 0) <= 0)) way = 'panel' }
        else if (small && to === 'up') way = 'panel'
        else if (to === 'down') way = 'close'
        if (way === 'panel') { setReady(true); panel.current!.dataset.lift = ''; room = lowered(panel.current!); from = drawer.current!.hold() }
        if (way === 'close') { room = el.current!.offsetHeight; lift(el.current!); from = stage!.hold() }
        if (way === 'song') { room = covers.current!.el.offsetWidth + GAP; from = covers.current!.hold() }
        return !!way
      },
      move(dx, dy) {
        if (way === 'panel') { const y = from + dy; drawer.current!.set(y < 0 ? stretch(y) : y > room ? room + stretch(y - room) : y) }
        else if (way === 'close') stage!.set(Math.max(0, from + dy))
        else { const { index, queue } = usePlayer.getState(), end = (dx > 0 && index <= 0) || (dx < 0 && index >= queue.length - 1); covers.current!.set(from + (end ? stretch(dx, room) : dx)) }
      },
      end(vx, vy, dx, dy) {
        if (way === 'panel') {
          const up = heading(from + dy, vy) < room / 2, d = drawer.current!
          if (up !== state.current.raised) { panelSpeed.current = vy; return setRaised(up) }
          return void d.to(up ? 0 : room, vy).then(ok => { if (ok) { delete d.el.dataset.lift; d.rest() } })
        }
        if (way === 'close') {
          if (heading(from + dy, vy) > room * 0.34) { letGo = vy; return useUI.getState().set({ full: false }) }
          return void stage!.to(0, vy).then(ok => { if (ok) { delete el.current!.dataset.moving; stage!.rest(); covered(true) } })
        }
        const { index } = usePlayer.getState(), go = Math.abs(heading(dx, vx)) > room * 0.42 ? Math.sign(dx) : 0
        coverSpeed = vx
        if (go < 0) void next()
        if (go > 0 && index > 0) previous(true)
        // Nothing to move on to yet, so it springs back where it was.
        if (usePlayer.getState().index === index) { coverSpeed = 0; void covers.current!.to(-index * room, vx).then(ok => { if (ok) covers.current!.rest() }) }
      },
    })
    // A trackpad or wheel raises and lowers the panel too.
    const wheel = (e: WheelEvent) => {
      if (!phone() || Math.abs(e.deltaY) < 12 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      if (!state.current.raised && e.deltaY > 0) { setReady(true); setRaised(true) }
      else if (state.current.raised && e.deltaY < 0 && ((e.target as Element).closest('.pane')?.scrollTop ?? 0) <= 0) setRaised(false)
    }
    const node = el.current!
    node.addEventListener('wheel', wheel, { passive: true })
    return () => { off(); node.removeEventListener('wheel', wheel) }
  }, [has])

  if (!track) return null
  const close = () => useUI.getState().set({ full: false }), ui = useUI.getState()
  return (
    <div ref={el} className={cx('full', open && 'open')} style={{ '--tint': tint } as CSSProperties} inert={!open} role="dialog" aria-label="Now playing">
      <Wash tint={tint} />
      <header className="full-top">
        <IconButton label="Close player" icon="down" size={26} onClick={close} />
        <span className="full-from"><b>From {sourceOf(track).name}</b>{track.album && track.album !== sourceOf(track).name && <i>{track.album}</i>}</span>
        <IconButton label="Sleep timer" icon="moon" size={21} on={sleep !== null} onClick={() => ui.set({ sheet: { name: 'sleep' } })} />
        <IconButton label="More" icon="dots" size={22} onClick={() => ui.set({ sheet: { name: 'track', track } })} />
      </header>
      <div className="full-main">
        <Covers slide={covers} />
        <div className="full-controls">
          <div className="full-title">
            <div key={track.id} className="arrive"><h1>{track.title}</h1><p>{ad ? <button className="text-btn" onClick={showAd}>Ad on YouTube Music. Open it</button> : slow ? `Waiting for ${sourceOf(track).name}. It is slow right now.` : track.artist}</p></div>
            <LikeButton glass />
          </div>
          {isLive(track) ? <p className="live">Live</p> : <><Seek /><Times /></>}
          <div className="transport">
            <Shuffle size={22} />
            <IconButton label="Previous" icon="previous" size={32} onClick={() => previous()} />
            <PlayButton size={34} className="big accent" />
            <IconButton label="Next" icon="next" size={32} onClick={() => next()} />
            <Repeat />
          </div>
          <PlaysOn />
        </div>
      </div>
      <div ref={panel} className={cx('full-panel glass', raised && 'raised')}>
        <button type="button" className="panel-grip" aria-expanded={raised} aria-label={raised ? 'Lower panel' : 'Raise panel'} onClick={() => { setReady(true); setRaised(r => !r) }}><i /></button>
        <Panel ready={ready} pager={pager} onPick={() => { const up = state.current.raised || !phone(); setReady(true); setRaised(true); return up }} />
      </div>
    </div>
  )
}

/** How far down the panel rests, with only its handle and names in view. The same sum as in app.css, which keeps the phone's bottom edge in scroll-padding. */
const lowered = (el: HTMLElement) => el.offsetHeight - 84 - (parseFloat(getComputedStyle(el).scrollPaddingBottom) || 0)
