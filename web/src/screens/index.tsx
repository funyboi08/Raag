import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Art, Bars, cx, Empty, IconButton, placeIcon, Skeleton, useRemote, useSettled } from '../components/bits'
import { Icon } from '../components/Icon'
import { Coming, DownloadButton } from '../components/save'
import { CardRow, Rail, ShelfView, ShowAll, TrackList } from '../components/lists'
import { openService, SERVICES, serviceName } from '../components/sheets'
import { call, platform, ytm } from '../lib/bridge'
import { sizedArt } from '../lib/art'
import { drawn } from '../lib/cover'
import { later } from '../lib/later'
import { useAway } from '../lib/online'
import { normalise } from '../lib/match'
import { moodArt } from '../lib/moodArt'
import { plural, totalText } from '../lib/text'
import { ready, type Card, type Collection, type Found, type Mood, type Part, type Playlist, type Shelf, type Suggestions, type Track } from '../lib/types'
import { useLibrary } from '../store/library'
import { saved } from '../store/offline'
import { lastHome } from '../lib/lastHome'
import { matchPlaylist, useMatching } from '../store/matcher'
import { stillThere } from '../store/youtube'
import { current, playAll, playSong, toggle, toggleShuffle, usePlayer } from '../store/player'
import { useUI, type Route } from '../store/ui'
import { archiveItem, freeSearch, isLive } from '../lib/free'
import { FreeMusic, FreeOnHome, FreePage } from './free'
import { DayPage, RaagOfTheHour, RaagPage } from './raags'
import { AddFolder, Back, signIn } from './parts'

const SettingsPage = later(() => import('./settings').then(m => m.SettingsPage)), Downloads = later(() => import('./settings').then(m => m.Downloads))

export function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'home': return <Home />
    case 'search': return <Search />
    case 'library': return <Library />
    case 'create': return <Create />
    case 'accounts': return <Accounts />
    case 'settings': return <SettingsPage />
    case 'downloads': return <Downloads />
    case 'offline': return <OfflinePage />
    case 'day': return <DayPage />
    case 'free': return <FreePage />
    case 'raag': return <RaagPage key={route.raag} raag={route.raag} />
    case 'mood': return <MoodPage mood={route.mood} />
    case 'collection': return <CollectionPage key={route.id} route={route} />
    case 'playlist': return <PlaylistPage key={route.id} id={route.id} />
    case 'liked': return <SongsPage title="Liked songs" id="raag:liked" pick="liked" empty="Press the heart on any song and it lands here." />
    case 'device': return <SongsPage title="On this device" id="raag:device" pick="device" empty={platform === 'android' ? 'Raag plays the music files saved on this phone.' : 'Add a folder of songs and they show up here.'} />
  }
}

function Avatar() {
  const a = useUI(s => s.account)
  return <button type="button" className="avatar glass" aria-label="Settings" onClick={() => useUI.getState().go({ name: 'settings' })}>{a.photo ? <img src={drawn(a.photo)} alt="" /> : <Icon name="settings" size={22} />}</button>
}

function Offline({ error, retry, free }: { error: string; retry(): void; free?: boolean }) {
  const away = useAway(s => s.away)
  if (away) return <Empty icon="radio" title="You are offline" action={<button className="btn" onClick={() => useUI.getState().go({ name: 'offline' })}>Available offline</button>}>This page was not saved on this device yet. Your saved music still plays.</Empty>
  return <Empty icon="radio" title={free ? 'The free music did not load' : 'YouTube Music did not load'} action={<button className="btn" onClick={() => { if (!free) void call('ytm.reload').catch(() => {}); retry() }}>Try again</button>}>{error}</Empty>
}

type HomePage = { shelves: Shelf[]; next?: string }
/** The last home page is kept on this device, so the next launch opens on music instead of placeholders. */
function useHome() {
  const r = useRemote<HomePage>('home', async () => { const h = await ytm<HomePage>('home'); if (h.shelves.length) lastHome.keep(h); return h })
  return { ...r, data: r.data ?? (r.error && !useAway.getState().away ? undefined : (lastHome.page as HomePage | undefined)) }
}

type Filter = 'all' | 'free' | 'ytm' | 'device'
function Home() {
  const [filter, setFilter] = useState<Filter>('all')
  const [recents, places, device] = useLibrary(useShallow(s => [s.recents, s.places, s.device]))
  const home = useHome()
  const quick = recents.slice(0, recents.length < 6 ? 4 : 6)      // Even counts fill whole rows.
  return (
    <div className="screen">
      <div className="topbar"><Avatar />
        <div className="segments glass" role="tablist">{([['all', 'All'], ['free', 'Free'], ['ytm', 'YouTube'], ['device', 'Device']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{l}</button>)}</div>
      </div>
      {filter === 'device' ? <DeviceSongs tracks={device} /> : filter === 'free' ? <FreeMusic /> : (
        <>
          {filter === 'all' && quick.length > 3 && <div className="quick glass" data-count={quick.length}>{quick.map((t, i) => <Quick key={t.id} track={t} onPlay={() => playAll(quick, i)} />)}</div>}
          {filter === 'all' && <RaagOfTheHour />}
          {filter === 'all' && places.length > 0 && <section className="shelf"><h2>Jump back in</h2><Rail>{places.map(c => <PlaceTile key={c.id} card={c} />)}</Rail></section>}
          {filter === 'all' && <FreeOnHome />}
          {home.data?.shelves.map((s, i) => <ShelfView key={i + s.title} shelf={s} />)}
          {!home.data && (home.error ? <Offline error={home.error} retry={home.retry} /> : <Skeleton tiles />)}
          {home.fresh && home.data?.next && <More key={home.data.next} load={async () => { const d = home.data!, m = await ytm<{ shelves: Shelf[]; next?: string }>('home', { next: d.next }); home.update({ shelves: [...d.shelves, ...m.shelves], next: m.shelves.length ? m.next : undefined }) }} />}
        </>
      )}
    </div>
  )
}

/** Loads the next shelves before the end of the page is reached. Turns into a button if that fails. */
function More({ load }: { load(): Promise<void> }) {
  const el = useRef<HTMLDivElement>(null), busy = useRef(false)
  // Placeholders move all the time, which costs power even far below the screen. So they wait until they are needed.
  const [failed, setFailed] = useState(false), [near, setNear] = useState(false)
  const run = () => { if (busy.current) return; busy.current = true; setFailed(false); setNear(true); load().catch(() => setFailed(true)).finally(() => { busy.current = false }) }
  useEffect(() => {
    const watch = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) run() }, { root: document.getElementById('scroller'), rootMargin: '900px 0px' })
    watch.observe(el.current!)
    return () => watch.disconnect()
  }, [])
  return <div ref={el}>{failed ? <button className="btn more" onClick={run}>Show more</button> : near && <Skeleton tiles />}</div>
}

function PlaceTile({ card }: { card: Card }) {
  // One of Raag's own lists can have more songs now than at the last visit.
  const songs = useLibrary(s => (card.id === 'raag:liked' ? s.liked : card.id === 'raag:device' ? s.device : card.id === 'raag:downloads' ? [...s.device, ...s.kept].filter(t => t.saved) : card.id === 'raag:offline' ? [...s.kept, ...s.device] : s.playlists.find(p => 'raag:' + p.id === card.id)?.tracks)?.length)
  return <button type="button" className="tile" onClick={() => useUI.getState().openCard(card)}><Art url={card.art} seed={card.title} px={176} icon={placeIcon(card.id)} /><span className="tile-title">{card.title}</span><span className="tile-sub">{songs === undefined ? card.subtitle : plural(songs, 'song')}</span></button>
}

function Quick({ track, onPlay }: { track: Track; onPlay(): void }) {
  const here = usePlayer(s => current(s)?.id === track.id)
  return <button type="button" className={cx('quick-item', here && 'here')} onClick={onPlay}><Art url={track.art} seed={track.title} px={48} /><span className="row-text"><span className="row-title">{track.title}</span><span className="row-sub">{track.artist}</span></span></button>
}

const FILTERS = [['all', 'All'], ['free', 'Free music'], ['songs', 'Songs'], ['albums', 'Albums'], ['artists', 'Artists'], ['playlists', 'Playlists'], ['device', 'On device']] as const

/** What was being looked for, so going back from an artist or album finds the results still there. */
let looking = { text: '', done: false }

/** The newest answer. While the next one is on its way, the one before stays, so the page never blinks. */
function useNewest<T>(value: T | undefined, on: boolean) {
  const last = useRef<T>(undefined)
  if (!on) last.current = undefined
  else if (value !== undefined) last.current = value
  return last.current
}

/** Remembers what was opened from the results. */
const found = (card: Card) => useLibrary.getState().searched(card)
const foundSong = (t: Track) => found({ kind: 'song', id: t.id, title: t.title, subtitle: t.artist, art: t.art, track: t })
const KINDS = { song: 'Song', artist: 'Artist', album: 'Album', playlist: 'Playlist', podcast: 'Podcast' }
/** YouTube Music often names the kind already. */
const kindOf = (c: Card) => (/^(song|artist|album|single|ep|playlist|podcast|episode)\b/i.test(c.subtitle) ? c.subtitle : [isLive(c.track) ? 'Radio' : KINDS[c.kind], c.subtitle].filter(Boolean).join(' • '))

function Recent({ again }: { again(words: string): void }) {
  const list = useLibrary(s => s.searches), [all, setAll] = useState(false)
  if (!list.length) return null
  const open = (f: Found) => {
    if (f.kind === 'words') return again(f.title)
    found(f)
    if (f.track) void playSong(f.track); else useUI.getState().openCard(f)
  }
  return (
    <section className="shelf">
      <div className="shelf-head"><h2>Recent searches</h2><button type="button" className="text-btn" onClick={() => useLibrary.getState().unsearch()}>Clear all</button></div>
      {list.slice(0, all ? 50 : 8).map(f => <CardRow key={f.id} icon={f.kind === 'words' ? 'search' : undefined} card={f.kind === 'words' ? { ...f, kind: 'song', subtitle: 'Search' } : { ...f, subtitle: kindOf(f) }} onPick={() => open(f)}
        right={<IconButton label={`Remove ${f.title} from recent searches`} icon="close" size={18} onClick={() => useLibrary.getState().unsearch(f.id)} />} />)}
      {list.length > 8 && <button type="button" className="btn small" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</button>}
    </section>
  )
}

function Search() {
  const [text, setText] = useState(looking.text), [done, setDone] = useState(looking.done), [filter, setFilter] = useState<string>('all')
  looking = { text, done }
  const typed = useDeferredValue(text.trim())
  // Words and best matches come first, a moment after each key. Everything else follows once the typing pauses.
  const soon = useSettled(typed, 110), query = useSettled(typed, done ? 0 : 420)
  const [device, playlists] = useLibrary(useShallow(s => [s.device, s.playlists]))
  const mine = useMemo(() => {
    const q = normalise(typed), has = (words: string) => normalise(words).includes(q)
    return q ? { songs: device.filter(t => has(`${t.title} ${t.artist} ${t.album ?? ''}`)), lists: playlists.filter(p => has(p.name)) } : { songs: [], lists: [] }
  }, [typed, device, playlists])
  const early = useRemote(soon && !done ? 'suggest:' + soon.toLowerCase() : null, () => ytm<Suggestions>('suggest', { query: soon }), false)
  const hint = useNewest(early.data, !!typed && !done)
  const online = useRemote(query && filter !== 'device' ? `search:${filter}:${query.toLowerCase()}` : null, () => (filter === 'free' ? freeSearch(query) : ytm<Shelf[]>('search', { query, filter })), done && query === typed)
  /** YouTube Music sends twenty results at a time. The next ones join them. */
  const further = async (shelf: Shelf, next: string) => {
    const p = await ytm<Part>('part', { next, search: true }), list = online.data
    if (!list?.some(s => s.next === next)) return
    const have = new Set(shelf.items.map(i => i.id)), items = [...shelf.items, ...p.items.filter(i => !have.has(i.id))]
    online.update(list.map(s => (s.next === next ? { ...s, items, next: p.items.length ? p.next : undefined } : s)), false)
  }
  const shown = useNewest(online.data, !!typed && filter !== 'device')
  const moods = useRemote('moods', () => ytm<Mood[]>('moods'))
  const home = useHome()
  const fresh = home.data?.shelves.find(s => s.layout === 'cards')
  const box = useRef<HTMLInputElement>(null)
  const go = (q: string) => {
    const words = q.trim()
    useLibrary.getState().searched({ kind: 'words', id: 'words:' + words.toLowerCase(), title: words })
    setText(q); setDone(true); box.current?.blur()
  }
  const clear = () => { setText(''); setDone(false); setFilter('all'); box.current?.focus() }
  const best = !done && filter === 'all' ? hint?.items.slice(0, 4) ?? [] : []
  const onDevice = filter === 'device' || (filter === 'all' && mine.songs.length > 0)
  return (
    <div className="screen searching">
      <div className="topbar"><Avatar /><h1>Search</h1><IconButton label="Import a playlist" icon="import" onClick={() => useUI.getState().set({ sheet: { name: 'import' } })} /></div>
      <form className="searchbox glass" role="search" onSubmit={e => { e.preventDefault(); if (text.trim()) go(text) }}>
        <Icon name="search" size={24} />
        <input ref={box} aria-label="Search songs, artists and albums" placeholder="What do you want to listen to?" value={text} enterKeyHint="search" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} onChange={e => { setText(e.target.value); setDone(false) }} />
        {text && <IconButton label="Clear search" icon="close" size={18} onClick={clear} />}
      </form>
      {typed ? (
        <>
          {!done && hint && hint.words.length > 0 && <div className="hints">{hint.words.slice(0, 4).map(w => <button key={w} type="button" className="menu-item" onClick={() => go(w)}><Icon name="search" size={18} /><Finish typed={typed} words={w} /></button>)}</div>}
          <div className="chips" role="tablist">{FILTERS.map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{l}</button>)}</div>
          {best.length > 0 && <Results shelf={{ title: 'Best matches', layout: 'songs', items: best }} />}
          {onDevice && <section className="shelf"><h2>On this device</h2>{mine.songs.length ? <TrackList tracks={filter === 'all' ? mine.songs.slice(0, 4) : mine.songs.slice(0, 200)} onPick={foundSong} /> : <p className="quiet">No songs on this device match “{typed}”.</p>}</section>}
          {filter === 'all' && mine.lists.length > 0 && <section className="shelf"><h2>Your playlists</h2>{mine.lists.slice(0, 4).map(p => { const card: Card = { kind: 'playlist', id: 'raag:' + p.id, title: p.name, subtitle: plural(p.tracks.length, 'song'), art: p.art ?? p.tracks[0]?.art }; return <CardRow key={p.id} card={card} onPick={() => { found(card); useUI.getState().openCard(card) }} /> })}</section>}
          {filter !== 'device' && (shown
            ? shown.length ? shown.map(s => <Results key={s.title} shelf={s} more={shown === online.data ? n => further(s, n) : undefined} />) : query === typed && <Empty icon="search" title={`Nothing for “${typed}”`}>Check the spelling or try the artist’s name.</Empty>
            : online.error ? <Offline error={online.error} retry={online.retry} free={filter === 'free'} /> : !best.length && <Skeleton />)}
        </>
      ) : (
        <>
          <Recent again={go} />
          {fresh && <section className="shelf"><h2>{fresh.title || 'Discover something new'}</h2><Rail className="tall">{fresh.items.map((c, i) => <button key={i} type="button" className="tall-card" onClick={() => (c.track ? playAll([c.track]) : useUI.getState().openCard(c))}><Art url={c.art} seed={c.title} px={200} /><span>{c.title}</span></button>)}</Rail></section>}
          <section className="shelf"><h2>Browse all</h2>
            {moods.data ? <div className="moods">{moods.data.map((m, i) => <MoodTile key={m.title} mood={m} tone={(i + (i >> 1)) % 4} />)}</div>
              : moods.error ? <Offline error={moods.error} retry={moods.retry} /> : <div className="moods" aria-hidden>{Array.from({ length: 8 }, (_, i) => <span key={i} className="mood ghost" />)}</div>}
          </section>
        </>
      )}
    </div>
  )
}

/** The words that would complete what is typed: the new part stands out. */
function Finish({ typed, words }: { typed: string; words: string }) {
  const starts = words.toLowerCase().startsWith(typed.toLowerCase())
  return <span className="finish">{starts ? <><i>{words.slice(0, typed.length)}</i>{words.slice(typed.length)}</> : words}</span>
}

/** Asks for more once the end of a list comes near. */
function End({ next, load }: { next: string; load(next: string): Promise<void> }) {
  const el = useRef<HTMLDivElement>(null), now = useRef(load)
  now.current = load
  useEffect(() => {
    let busy = false
    const watch = new IntersectionObserver(e => { if (busy || !e.some(x => x.isIntersecting)) return; busy = true; void now.current(next).catch(() => { busy = false }) }, { root: document.getElementById('scroller'), rootMargin: '900px 0px' })
    watch.observe(el.current!)
    return () => watch.disconnect()
  }, [next])
  return <div ref={el} className="quiet" role="status">Loading more</div>
}

function Results({ shelf, more }: { shelf: Shelf; more?(next: string): Promise<void> }) {
  const tracks = shelf.items.map(i => i.track).filter((t): t is Track => !!t)
  const cards = shelf.items.filter(i => !i.track)
  return <section className="shelf">{shelf.title && <h2>{shelf.title}</h2>}{cards.map((c, i) => <CardRow key={i + c.id} card={c} onPick={() => { found(c); useUI.getState().openCard(c) }} />)}{tracks.length > 0 && <TrackList tracks={tracks} loose onPick={foundSong} />}{shelf.next && more && <End next={shelf.next} load={more} />}</section>
}

function MoodTile({ mood, tone }: { mood: Mood; tone: number }) {
  const box = useRef<HTMLButtonElement>(null), [ok, setOk] = useState<string>()
  const url = useSyncExternalStore(moodArt.watch, () => moodArt.of(mood))
  useEffect(() => (url ? undefined : moodArt.when(box.current!, mood)), [url, mood])
  return (
    <button ref={box} type="button" className="mood glass" data-p={tone} onClick={() => useUI.getState().go({ name: 'mood', mood })}>
      <span>{mood.title}</span>
      {url && <img key={url} src={drawn(sizedArt(url, 180))} alt="" loading="lazy" decoding="async" draggable={false} data-ok={ok === url || undefined} onLoad={() => setOk(url)} onError={() => moodArt.failed(mood, url)} />}
    </button>
  )
}

function MoodPage({ mood }: { mood: Mood }) {
  const r = useRemote(`mood:${mood.id}:${mood.params}`, () => ytm<Shelf[]>('mood', { id: mood.id, params: mood.params }))
  return <div className="screen"><Back title={mood.title} />{r.data?.map((s, i) => <ShelfView key={i} shelf={s} />)}{!r.data && (r.error ? <Offline error={r.error} retry={r.retry} /> : <><Skeleton tiles /><Skeleton tiles /></>)}</div>
}

/** The same switch as in the player. It says what it did, because nothing else on this page moves. */
function ShuffleSwitch() {
  const on = usePlayer(s => s.shuffle)
  return <IconButton label="Shuffle" icon="shuffle" size={26} on={on} className="switch-btn" onClick={() => { toggleShuffle(); useUI.getState().say(on ? 'Shuffle is off' : 'Shuffle is on') }} />
}

function Header({ title, subtitle, detail, art, round, bare, tracks, card, children }: { bare?: boolean; title: string; subtitle: string; detail?: string; art?: string; round?: boolean; tracks: Track[]; card: Card; children?: React.ReactNode }) {
  const [here, playing] = usePlayer(useShallow(s => { const id = current(s)?.id, on = !!id && tracks.some(t => t.id === id); return [on, on && s.status === 'playing'] }))
  return (
    <header className={cx('coll-head', round && 'round', bare && 'bare')}>
      <Art url={art} seed={title} px={268} eager icon={placeIcon(card.id)} />
      <div className="coll-info">
        <div className="coll-title"><h1>{title}</h1>{detail && <span>{detail}</span>}</div>
        <p>{subtitle}</p>
        <div className="coll-actions">{children}<span className="gap" />
          <ShuffleSwitch />
          <button type="button" className="play accent" aria-label={playing ? 'Pause' : `Play ${title}`} disabled={!tracks.length} onClick={() => (here ? toggle() : playAll(tracks, -1, card))}><Icon name={playing ? 'pause' : 'play'} size={28} /></button>
        </div>
      </div>
    </header>
  )
}

function CollectionPage({ route }: { route: Extract<Route, { name: 'collection' }> }) {
  const free = route.id.startsWith('free:')
  // An artist's albums and singles share one address, and differ in what is asked for.
  const grid = /^(MPAD|FE)/.test(route.id)
  const r = useRemote('coll:' + route.id + (grid ? route.params ?? '' : ''), () => (free ? archiveItem(route.id.slice(5)) : ytm<Collection>('collection', { id: route.id, params: route.params }).then(c => ({ ...c, tracks: stillThere(c.tracks) }))))
  const [loading, setLoading] = useState(false), copying = useRef(false)
  const c = r.data, list = route.kind === 'playlist' && !free
  const kept = useLibrary(s => s.playlists.some(p => p.sourceUrl === route.id))
  const card: Card = { kind: route.kind, id: route.id, title: c?.title || route.title, subtitle: c?.subtitle ?? '', art: c?.art ?? route.art, params: route.params }
  /** The rest of a long list comes by itself, so that playing, shuffling and downloading it means all of it. */
  const more = async () => {
    if (!c?.next || loading) return
    setLoading(true)
    try { const m = await ytm<{ tracks: Track[]; next?: string }>('more', { next: c.next }); const tracks = [...c.tracks, ...stillThere(m.tracks)], next = m.tracks.length ? m.next : undefined; r.update({ ...c, tracks, next }, !next || tracks.length < 600) } catch { r.update({ ...c, next: undefined }, false) } finally { setLoading(false) }
  }
  useEffect(() => { if (!r.fresh || !c?.next || loading) return; const t = setTimeout(() => void more(), 200); return () => clearTimeout(t) }, [r.fresh, c?.next, loading])
  /** A copy needs all of them. */
  const copy = async (): Promise<Playlist | undefined> => {
    const have = useLibrary.getState().playlists.find(p => p.sourceUrl === route.id)
    if (have || !c || copying.current) return have
    copying.current = true
    if (r.fresh && c.next) useUI.getState().say('Copying the whole playlist')
    const tracks = [...c.tracks]
    try { for (let next = r.fresh ? c.next : undefined, i = 0; next && i < 100; i++) { const m = await ytm<{ tracks: Track[]; next?: string }>('more', { next }); tracks.push(...stillThere(m.tracks)); next = m.tracks.length ? m.next : undefined } } catch { /* What is here is better than nothing. */ }
    copying.current = false
    return useLibrary.getState().keep({ name: c.title, from: free ? 'free' : 'ytmusic', art: c.art, sourceUrl: route.id, tracks })
  }
  const save = async () => { if (kept) return useUI.getState().say('Already in your library'); if (await copy()) useUI.getState().say(list ? 'Saved to your library. You can add songs to it there' : 'Saved to your library') }
  /** Only the account that made a playlist can add to it. Anyone else gets a copy in Raag to add to. */
  const add = async () => {
    if (c?.own) return useUI.getState().set({ sheet: { name: 'addSongs', id: route.id, title: c.title, youtube: true } })
    const p = await copy()
    if (p) { useUI.getState().go({ name: 'playlist', id: p.id }); useUI.getState().set({ sheet: { name: 'addSongs', id: p.id, title: p.name } }) }
  }
  const songs = route.kind === 'artist' ? c?.shelves.find(s => s.layout === 'songs' && s.more) : undefined
  if (grid) return (
    <div className="screen">
      <Back title={route.title} />
      {!c && (r.error ? <Offline error={r.error} retry={r.retry} /> : <Skeleton rows={8} />)}
      {c && <div className="cards-col">{c.shelves.flatMap(s => s.items).map((x, i) => <CardRow key={i + x.id} card={x} />)}</div>}
    </div>
  )
  return (
    <div className="screen">
      <Back />
      <Header title={card.title} subtitle={card.subtitle} detail={c?.detail} art={card.art} round={route.kind === 'artist'} tracks={c?.tracks ?? []} card={card}>
        {route.kind !== 'artist' && <IconButton glass className={cx(kept && 'lit')} label={kept ? 'In your library' : 'Save to your library'} icon={kept ? 'check' : 'plus'} size={18} disabled={!c?.tracks.length} onClick={() => void save()} />}
        <IconButton label="Add all to a playlist" icon="queue" size={22} disabled={!c?.tracks.length} onClick={() => useUI.getState().set({ sheet: { name: 'addTo', tracks: c!.tracks } })} />
        {route.kind !== 'artist' && <DownloadButton title={card.title} tracks={c?.tracks ?? []} page={free ? undefined : c?.list ? { list: c.list } : { browse: route.id }} />}
      </Header>
      {free && c && <Coming tracks={c.tracks} />}
      {!c && (r.error ? <Offline error={r.error} retry={r.retry} free={free} /> : <Skeleton rows={8} />)}
      {c && list && (c.own || c.tracks.length > 0) && <AddRow text={c.own ? 'They also show up in YouTube Music' : 'To your own copy of this playlist, in Raag'} onPick={() => void add()} />}
      {c && c.tracks.length > 0 && <TrackList tracks={c.tracks} from={card} youtube={c.own ? { id: route.id, title: c.title } : undefined} plain={route.kind === 'album'} onEnd={c.next && r.fresh ? more : undefined} />}
      {songs && <div className="shelf-head"><span className="quiet">The most played</span><ShowAll shelf={songs} by={card.title} /></div>}
      {free && c?.description && <p className="note">{c.description}</p>}
      {c?.shelves.filter(s => s.layout === 'cards').map((s, i) => <ShelfView key={i} shelf={s} />)}
      {c && !c.tracks.length && !c.shelves.length && <Empty icon="library" title="Nothing to show">This may be private. Sign in to YouTube Music to open it.</Empty>}
    </div>
  )
}

/** The first row of a playlist. */
const AddRow = ({ text, onPick }: { text: string; onPick(): void }) => <CardRow icon="plus" card={{ kind: 'playlist', id: 'add', title: 'Add songs', subtitle: text }} onPick={onPick} />

function PlaylistPage({ id }: { id: string }) {
  const p = useLibrary(s => s.playlists.find(x => x.id === id))
  const left = useMatching(s => (s.id === id ? s.left : 0))
  useEffect(() => { if (p?.tracks.some(t => !ready(t) && !t.missing)) void matchPlaylist(id) }, [id])
  if (!p) return <div className="screen"><Back /><Empty icon="library" title="This playlist was deleted" /></div>
  const card: Card = { kind: 'playlist', id: 'raag:' + id, title: p.name, subtitle: plural(p.tracks.length, 'song'), art: p.art ?? p.tracks.find(t => t.art)?.art }
  const missing = p.tracks.filter(t => t.missing).length, add = () => useUI.getState().set({ sheet: { name: 'addSongs', id, title: p.name } })
  const time = p.tracks.reduce((n, t) => n + (t.duration ?? 0), 0)
  return (
    <div className="screen">
      <Back />
      <Header title={p.name} subtitle={`${plural(p.tracks.length, 'song')}${time ? `, ${totalText(time)}` : ''}`} detail={p.from === 'raag' ? 'Playlist' : `From ${serviceName(p.from)}`} art={card.art} tracks={p.tracks} card={card}>
        <IconButton label="Edit playlist" icon="dots" onClick={() => useUI.getState().set({ sheet: { name: 'playlistMenu', id } })} />
        <DownloadButton title={p.name} tracks={p.tracks} playlistId={id} />
      </Header>
      <Coming tracks={p.tracks} />
      {left > 0 && <div className="progress glass" role="status"><Bars /><span>Finding songs on YouTube Music. {left} to go, and you can play already.</span><i style={{ transform: `scaleX(${1 - left / Math.max(1, p.tracks.length)})` }} /></div>}
      {!left && missing > 0 && <p className="note">{plural(missing, 'song')} had no match on YouTube Music or this device.</p>}
      {p.tracks.length ? <><AddRow text="Search and add to this playlist" onPick={add} /><TrackList tracks={p.tracks} from={card} playlistId={id} /></> : <Empty icon="plus" title="No songs yet" action={<button className="btn" onClick={add}>Add songs</button>}>Search for songs and press one to add it. Every song’s menu has Add to playlist too.</Empty>}
    </div>
  )
}

function SongsPage({ title, id, pick, empty }: { title: string; id: string; pick: 'liked' | 'device'; empty: string }) {
  const tracks = useLibrary(s => s[pick])
  const card: Card = { kind: 'playlist', id, title, subtitle: plural(tracks.length, 'song'), art: tracks.find(t => t.art)?.art }
  return (
    <div className="screen"><Back />
      <Header title={title} subtitle={card.subtitle} art={card.art} bare={!tracks.length} tracks={tracks} card={card}>{pick === 'device' ? <AddFolder small /> : <DownloadButton title={title} tracks={tracks} playlistId="liked" />}</Header>
      {pick === 'liked' && <Coming tracks={tracks} />}
      {tracks.length ? <TrackList tracks={tracks} from={card} /> : <Empty icon={pick === 'liked' ? 'heart' : 'device'} title="No songs yet" action={pick === 'device' ? <AddFolder /> : undefined}>{empty}</Empty>}
    </div>
  )
}

function OfflinePage() {
  const [kept, device] = useLibrary(useShallow(s => [s.kept, s.device])), tracks = useMemo(() => saved(), [kept, device]), keeps = useUI(s => s.account.keeps)
  const card: Card = { kind: 'playlist', id: 'raag:offline', title: 'Available offline', subtitle: plural(tracks.length, 'song'), art: tracks.find(t => t.art)?.art }
  return (
    <div className="screen"><Back />
      <Header title={card.title} subtitle={card.subtitle} art={card.art} bare={!tracks.length} tracks={tracks} card={card} />
      <Coming />
      <p className="note">{keeps ? 'Songs stay on this device when you press Download, or once you have listened to them for ten seconds. They are here until you remove them.' : 'Free songs from Audius and the Internet Archive stay on this device when you press Download, or once you have listened to them for ten seconds. With YouTube Premium, songs from YouTube Music do too.'}</p>
      {tracks.length ? <TrackList tracks={tracks} from={card} /> : <Empty icon="check" title="No songs yet" action={<button className="btn" onClick={() => useUI.getState().go({ name: 'free' })}>Free music</button>}>{keeps ? 'Listen to something, or add your own files, and they show up here.' : 'Listen to free music, or add your own files, and they show up here.'}</Empty>}
    </div>
  )
}

function DeviceSongs({ tracks }: { tracks: Track[] }) {
  if (!tracks.length) return <Empty icon="device" title="Play the music you already own" action={<AddFolder />}>{platform === 'android' ? 'Raag lists the songs stored on this phone.' : 'Choose a folder. Raag reads MP3, AAC, ALAC, FLAC, WAV and AIFF.'}</Empty>
  return <section className="shelf"><div className="shelf-head"><h2>{plural(tracks.length, 'song')} on this device</h2><AddFolder small /></div><TrackList tracks={tracks} from={{ kind: 'playlist', id: 'raag:device', title: 'On this device', subtitle: plural(tracks.length, 'song'), art: tracks.find(t => t.art)?.art }} /></section>
}

const MINE = [['playlists', 'Playlists'], ['songs', 'Songs'], ['albums', 'Albums'], ['artists', 'Artists'], ['uploads', 'Uploads'], ['history', 'History']] as const
type MineName = (typeof MINE)[number][0]
const NOTHING: Record<MineName, string> = {
  playlists: 'You have no playlists on YouTube Music yet.', songs: 'Songs you save to your library on YouTube Music show up here. The ones you liked are in Playlists, under Liked Music.', albums: 'Albums you save on YouTube Music show up here.',
  artists: 'Artists show up here once you save their songs on YouTube Music.', uploads: 'Music you upload to YouTube Music on a computer shows up here.', history: 'What you play on YouTube Music shows up here.',
}
let mine: MineName = 'playlists'      // Going back from a playlist finds the same part of the library.

/** Everything that this account has on YouTube Music. */
function Mine() {
  const [what, setWhat] = useState(mine)
  mine = what
  return (
    <section className="shelf"><h2>From your YouTube Music</h2>
      <div className="chips" role="tablist" aria-label="Your YouTube Music">{MINE.map(([k, l]) => <button key={k} role="tab" aria-selected={what === k} onClick={() => setWhat(k)}>{l}</button>)}</div>
      <MinePart key={what} what={what} />
    </section>
  )
}

function MinePart({ what }: { what: MineName }) {
  const r = useRemote<Part | Card[]>(what === 'playlists' ? 'library' : 'mine:' + what, () => (what === 'playlists' ? ytm<Card[]>('library') : ytm<Part>('mine', { what })))
  const p: Part | undefined = Array.isArray(r.data) ? { items: r.data } : r.data
  useEffect(() => {
    if (!r.fresh || !p?.next) return
    let live = true
    const t = setTimeout(() => void ytm<Part>('part', { next: p.next }).then(m => { if (live) r.update({ items: [...p.items, ...m.items], next: m.items.length ? m.next : undefined }) }, () => { if (live) r.update({ ...p, next: undefined }, false) }), 200)
    return () => { live = false; clearTimeout(t) }
  }, [r.fresh, p?.next])
  // The history lists a song once for every day it was played.
  const tracks = useMemo(() => [...new Map((p?.items ?? []).flatMap(i => (i.track ? [[i.track.id, i.track] as const] : []))).values()], [p]), cards = p?.items.filter(i => !i.track) ?? []
  if (!p) return r.error ? <Offline error={r.error} retry={r.retry} /> : <Skeleton rows={4} />
  if (!p.items.length) return <p className="quiet">{NOTHING[what]}</p>
  return <>{cards.length > 0 && <div className="cards-col">{cards.map(c => <CardRow key={c.id} card={c} />)}</div>}{tracks.length > 0 && <TrackList tracks={tracks} />}</>
}

function Library() {
  const [playlists, liked, device, saved, kept] = useLibrary(useShallow(s => [s.playlists, s.liked.length, s.device.length, [...s.device, ...s.kept].filter(t => t.saved).length, s.kept.length]))
  const signedIn = useUI(s => s.account.signedIn)
  const asCard = (p: Playlist): Card => ({ kind: 'playlist', id: 'raag:' + p.id, title: p.name, subtitle: p.from === 'raag' ? plural(p.tracks.length, 'song') : `${plural(p.tracks.length, 'song')} from ${serviceName(p.from)}`, art: p.art ?? p.tracks.find(t => t.art)?.art })
  return (
    <div className="screen">
      <div className="topbar"><Avatar /><h1>Library</h1><IconButton label="Import a playlist" icon="import" onClick={() => useUI.getState().set({ sheet: { name: 'import' } })} /><IconButton label="New playlist" icon="plus" onClick={() => useUI.getState().set({ sheet: { name: 'newPlaylist' } })} /></div>
      <div className="cards-col">
        <CardRow card={{ kind: 'playlist', id: 'raag:liked', title: 'Liked songs', subtitle: plural(liked, 'song') }} />
        <CardRow card={{ kind: 'playlist', id: 'raag:device', title: 'On this device', subtitle: device ? plural(device, 'song') : 'Add your own files' }} />
        <CardRow card={{ kind: 'playlist', id: 'raag:downloads', title: 'Downloads', subtitle: saved ? plural(saved, 'song') : 'Songs you download show up here' }} />
        <CardRow card={{ kind: 'playlist', id: 'raag:offline', title: 'Available offline', subtitle: kept + device ? plural(kept + device, 'song') : 'Everything that plays without internet' }} />
        {playlists.map(p => <CardRow key={p.id} card={asCard(p)} />)}
      </div>
      {signedIn && <Mine />}
      {!signedIn && <div className="invite glass"><div><h3>You are listening without an account</h3><p>Playlists you make or import stay on this device and do not sync. Sign in to YouTube Music to see your own playlists here too.</p></div><button className="btn primary" onClick={signIn}>Sign in</button></div>}
    </div>
  )
}

function Create() {
  const ui = useUI.getState()
  const options = [
    { icon: 'import', title: 'Import a playlist', text: 'From YouTube Music, Spotify, Apple Music, Amazon Music or a file', run: () => ui.set({ sheet: { name: 'import' } }) },
    { icon: 'radio', title: 'Free music', text: 'Radio, songs and recordings without an account', run: () => ui.go({ name: 'free' }) },
    { icon: 'plus', title: 'New playlist', text: 'Start empty and add songs from anywhere', run: () => ui.set({ sheet: { name: 'newPlaylist' } }) },
    { icon: 'device', title: 'Songs on this device', text: 'Play your own files next to everything else', run: () => ui.go({ name: 'device' }) },
    { icon: 'download', title: 'Downloads', text: 'Music saved on this device, for when you are offline', run: () => ui.go({ name: 'downloads' }) },
    { icon: 'user', title: 'Connect an account', text: 'Sign in to the services you pay for', run: () => ui.go({ name: 'settings' }) },
  ]
  return <div className="screen"><div className="topbar"><Avatar /><h1>Add music</h1></div><div className="options">{options.map(o => <button key={o.title} type="button" className="option glass" onClick={o.run}><span className="glass option-icon"><Icon name={o.icon} size={24} /></span><span className="row-text"><span className="row-title">{o.title}</span><span className="option-text">{o.text}</span></span></button>)}</div></div>
}

function Accounts() {
  return (
    <div className="screen narrow">
      <Back title="Other services" />
      <p className="note">Opens the service’s own player inside Raag. Sign in there to listen with your subscription, or press Import on any playlist to bring it here.{platform === 'android' && ' What it plays goes on when you leave Raag or turn the screen off.'}</p>
      {SERVICES.slice(1).map(s => <section key={s.id} className="account glass"><span className="service-dot" style={{ background: s.color }} /><div><h3>{s.name}</h3></div><button className="btn" onClick={() => openService(s.id)}>Open</button></section>)}
    </div>
  )
}
