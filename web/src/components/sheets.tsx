import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, on, platform, ytm } from '../lib/bridge'
import { draggable, heading, phone, Slide, stretch } from '../lib/motion'
import { importedTrack, parseApplePage, parseListFile, parseSpotifyEmbed, readLink } from '../lib/importers'
import { plural } from '../lib/text'
import type { Collection, ImportedList, Service, Track } from '../lib/types'
import { useLibrary } from '../store/library'
import { matchPlaylist } from '../store/matcher'
import { playNext, playSong, sleepAfterSong, sleepIn, stayAwake, usePlayer } from '../store/player'
import { onMobileData, useAbout, useSettings } from '../store/settings'
import { useUI, type Sheet } from '../store/ui'
import { Art, IconButton } from './bits'
import { Devices } from './devices'
import { Icon } from './Icon'

export const SERVICES: { id: Exclude<Service, 'file'>; name: string; color: string }[] = [
  { id: 'ytmusic', name: 'YouTube Music', color: '#D8343F' },
  { id: 'spotify', name: 'Spotify', color: '#2E9E5B' },
  { id: 'apple', name: 'Apple Music', color: '#E04F6F' },
  { id: 'amazon', name: 'Amazon Music', color: '#2C8FB8' },
]
export const serviceName = (id: string) => SERVICES.find(s => s.id === id)?.name ?? (id === 'file' ? 'a file' : id === 'free' ? 'free music' : 'Raag')

/** Slides up from the foot of a phone, and can be pulled back down. On a wide window it opens in the middle. */
export function Sheets() {
  const sheet = useUI(s => s.sheet), close = () => useUI.getState().set({ sheet: null })
  const [shown, setShown] = useState<Sheet | null>(null)      // Stays until it has finished leaving.
  if (sheet && sheet !== shown) setShown(sheet)
  const box = useRef<HTMLDivElement>(null), shade = useRef<HTMLDivElement>(null), slide = useRef<Slide>(undefined), speed = useRef(0)
  const open = !!sheet, there = !!shown
  useLayoutEffect(() => {
    if (!there) return
    const el = box.current!, small = phone(), s = (slide.current?.el === el ? slide.current : (slide.current = new Slide(el, 'y')))
    const far = small ? el.offsetHeight + 20 : 26, v = speed.current, from = s.busy ? s.now : open ? far : 0
    speed.current = 0
    const fade = (n: HTMLElement) => n.animate([{ opacity: getComputedStyle(n).opacity }, { opacity: open ? 1 : 0 }], { duration: open ? 220 : 180, fill: 'forwards' })
    fade(shade.current!)
    if (!small) fade(el)
    void s.to(open ? 0 : far, v, from).then(ok => { if (!ok) return; if (open) s.rest(); else setShown(null) })
    if (open) el.focus({ preventScroll: true })
  }, [open, there])
  useEffect(() => {
    if (!there) return
    let from = 0
    return draggable(box.current!, {
      claim(way, target, touch) {
        if (!touch || !phone() || way !== 'down' || box.current!.scrollTop > 0 || (target.closest('.sheet-scroll')?.scrollTop ?? 0) > 0) return false
        from = slide.current!.hold()
        return true
      },
      move(_, dy) { const y = from + dy; slide.current!.set(y < 0 ? stretch(y) : y) },
      end(_, vy, __, dy) {
        if (heading(from + dy, vy) > box.current!.offsetHeight * 0.36) { speed.current = vy; return close() }
        void slide.current!.to(0, vy).then(ok => { if (ok) slide.current!.rest() })
      },
    })
  }, [there])
  if (!shown) return null
  return (
    <div className="scrim" data-leaving={!open || undefined} onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div ref={shade} className="scrim-shade" />
      <div ref={box} className="sheet glass blur" role="dialog" aria-modal tabIndex={-1}>
        <i className="sheet-grip" aria-hidden />
        {shown.name === 'import' && <Import list={shown.list} />}
        {shown.name === 'track' && <TrackMenu {...shown} />}
        {shown.name === 'addTo' && <AddTo tracks={shown.tracks} />}
        {shown.name === 'newPlaylist' && <NewPlaylist tracks={shown.tracks} />}
        {shown.name === 'playlistMenu' && <PlaylistMenu id={shown.id} />}
        {shown.name === 'sleep' && <SleepTimer />}
        {shown.name === 'download' && <Download />}
        {shown.name === 'devices' && <><Head title="Devices" /><Devices /></>}
      </div>
    </div>
  )
}

function Head({ title }: { title: string }) {
  return <header className="sheet-head"><h2>{title}</h2><IconButton label="Close" icon="close" size={20} onClick={() => useUI.getState().set({ sheet: null })} /></header>
}

function Item({ icon, children, onClick, danger }: { icon: string; children: React.ReactNode; onClick(): void; danger?: boolean }) {
  return <button type="button" className={'menu-item' + (danger ? ' danger' : '')} onClick={onClick}><Icon name={icon} size={21} />{children}</button>
}

export const openService = (service: Service) => call('service.open', { service }).catch(e => useUI.getState().say(e.message))

async function fetchList(link: string): Promise<ImportedList> {
  const target = readLink(link)
  if (!target) throw new Error('That is not a playlist or album link from YouTube Music, Spotify, Apple Music or Amazon Music.')
  if (target.service === 'amazon') throw new Error('Amazon Music does not show playlists to other apps. Open it below, sign in, then press Import on the playlist.')
  if (target.service === 'ytmusic') {
    const c = await ytm<Collection>('collection', { id: target.browseId })
    const tracks = [...c.tracks]
    for (let next = c.next, pages = 0; next && pages < 50; pages++) {
      const more = await ytm<{ tracks: Track[]; next?: string }>('more', { next })
      tracks.push(...more.tracks); next = more.next
    }
    if (!tracks.length) throw new Error('No songs found. If the playlist is private, sign in to YouTube Music first.')
    return { name: c.title, from: 'ytmusic', art: c.art, sourceUrl: link, tracks: tracks.map(t => ({ ...t, from: 'ytmusic' })) }
  }
  const html = await call<string>('page.read', { url: target.url })
  const list = target.service === 'spotify' ? parseSpotifyEmbed(html, link) : parseApplePage(html, link)
  if (!list?.tracks.length) throw new Error(`That ${serviceName(target.service)} playlist is private or empty. Open ${serviceName(target.service)} below to import it while signed in.`)
  return list
}

function Import({ list: given }: { list?: ImportedList }) {
  const [list, setList] = useState(given), [link, setLink] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => { if (given) setList(given) }, [given])
  const read = async () => {
    setBusy(true); setError('')
    try { setList(await fetchList(link)) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const pick = async (f?: File) => {
    if (!f) return
    const got = parseListFile(f.name, await f.text())
    if (got.tracks.length) { setError(''); setList(got) } else setError('No songs found in that file. Use a CSV, M3U or text list with one song per line.')
  }
  if (list) {
    const save = () => {
      const p = useLibrary.getState().keep(list)
      useUI.getState().go({ name: 'playlist', id: p.id })
      useUI.getState().say(`Imported ${plural(list.tracks.length, 'song')}`)
      void matchPlaylist(p.id)
    }
    return (
      <>
        <Head title="Import this playlist?" />
        <div className="preview">
          <Art url={list.art ?? list.tracks[0]?.art} seed={list.name} px={84} />
          <div><h3>{list.name}</h3><p>{plural(list.tracks.length, 'song')} from {serviceName(list.from)}</p></div>
        </div>
        {list.partial && <p className="note">{serviceName(list.from)} only shows the first {list.tracks.length} songs on a public link. For the rest, open {serviceName(list.from)} and import while signed in.</p>}
        <ul className="preview-list">{list.tracks.slice(0, 5).map((t, i) => <li key={i}><b>{t.title}</b> {t.artist}</li>)}{list.tracks.length > 5 && <li>and {list.tracks.length - 5} more</li>}</ul>
        <div className="sheet-actions"><button className="btn" onClick={() => { setList(undefined) }}>Back</button><button className="btn primary" onClick={save}>Import playlist</button></div>
      </>
    )
  }
  return (
    <>
      <Head title="Import a playlist" />
      <form onSubmit={e => { e.preventDefault(); if (link.trim()) void read() }}>
        <label className="field-label" htmlFor="import-link">Paste a playlist link</label>
        <div className="field glass"><Icon name="link" size={20} /><input id="import-link" value={link} onChange={e => setLink(e.target.value)} placeholder="https://" inputMode="url" autoComplete="off" spellCheck={false} />
          <button className="btn primary small" disabled={!link.trim() || busy}>{busy ? 'Reading' : 'Read'}</button></div>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="field-label">Private playlist? Sign in and import from the service</p>
      <div className="service-grid">
        {SERVICES.map(s => <button key={s.id} type="button" className="service glass" onClick={() => (s.id === 'ytmusic' ? useUI.getState().go({ name: 'settings' }) : openService(s.id))}><span className="service-dot" style={{ background: s.color }} />{s.name}</button>)}
      </div>
      <input ref={file} type="file" hidden accept=".csv,.tsv,.txt,.m3u,.m3u8,text/*" onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} />
      <Item icon="file" onClick={() => file.current?.click()}>Choose a CSV, M3U or text file</Item>
    </>
  )
}

function TrackMenu({ track, playlistId, index }: { track: Track; playlistId?: string; index?: number }) {
  const ui = useUI.getState(), close = () => ui.set({ sheet: null })
  const liked = useLibrary(s => s.liked.some(t => t.id === track.id)), ytmApp = useAbout(s => s.ytmApp)
  const act = (fn: () => void) => () => { close(); fn() }
  return (
    <>
      <div className="preview slim"><Art url={track.art} seed={track.title} px={56} /><div><h3>{track.title}</h3><p>{track.artist}</p></div><IconButton label="Close" icon="close" size={20} onClick={close} /></div>
      <Item icon={liked ? 'heartOn' : 'heart'} onClick={act(() => ui.say(useLibrary.getState().like(track) ? 'Added to liked songs' : 'Removed from liked songs'))}>{liked ? 'Remove from liked songs' : 'Add to liked songs'}</Item>
      <Item icon="plus" onClick={() => ui.set({ sheet: { name: 'addTo', tracks: [track] } })}>Add to playlist</Item>
      <Item icon="queue" onClick={act(() => { playNext(track); ui.say('Playing next') })}>Play next</Item>
      {(track.videoId || track.free?.startsWith('audius:')) && <Item icon="radio" onClick={act(() => void playSong(track))}>Play songs like this</Item>}
      {track.videoId && ytmApp && <Item icon="download" onClick={act(() => void call('ytm.app', { videoId: track.videoId }).catch(e => ui.say(e.message)))}>Download in the YouTube Music app</Item>}
      {track.albumId && <Item icon="library" onClick={() => ui.go({ name: 'collection', id: track.albumId!, kind: 'album', title: track.album ?? 'Album', art: track.art })}>Go to album</Item>}
      {track.artistId && <Item icon="user" onClick={() => ui.go({ name: 'collection', id: track.artistId!, kind: 'artist', title: track.artist })}>Go to artist</Item>}
      {track.missing && <Item icon="search" onClick={act(() => ui.set({ stack: [{ route: { name: 'search' }, top: 0 }] }))}>Search for it yourself</Item>}
      {playlistId && index !== undefined && <Item icon="trash" danger onClick={act(() => useLibrary.getState().edit(playlistId, p => ({ ...p, tracks: p.tracks.filter((_, i) => i !== index) })))}>Remove from this playlist</Item>}
    </>
  )
}

function AddTo({ tracks }: { tracks: Track[] }) {
  const playlists = useLibrary(s => s.playlists), ui = useUI.getState()
  return (
    <>
      <Head title="Add to playlist" />
      <Item icon="plus" onClick={() => ui.set({ sheet: { name: 'newPlaylist', tracks } })}>New playlist</Item>
      <div className="sheet-scroll">{playlists.map(p => (
        <button key={p.id} type="button" className="menu-item" onClick={() => { const n = useLibrary.getState().addTo(p.id, tracks); ui.set({ sheet: null }); ui.say(n ? `Added to ${p.name}` : `Already in ${p.name}`) }}>
          <Art url={p.art ?? p.tracks[0]?.art} seed={p.name} px={40} />{p.name}</button>))}</div>
    </>
  )
}

function NewPlaylist({ tracks }: { tracks?: Track[] }) {
  const [name, setName] = useState(''), ui = useUI.getState()
  return (
    <form onSubmit={e => { e.preventDefault(); if (!name.trim()) return; const p = useLibrary.getState().create(name.trim(), tracks); ui.go({ name: 'playlist', id: p.id }) }}>
      <Head title="New playlist" />
      <div className="field glass"><input autoFocus aria-label="Playlist name" placeholder="Playlist name" value={name} onChange={e => setName(e.target.value)} maxLength={120} /></div>
      <div className="sheet-actions"><button className="btn primary" disabled={!name.trim()}>Create playlist</button></div>
    </form>
  )
}

function PlaylistMenu({ id }: { id: string }) {
  const p = useLibrary(s => s.playlists.find(x => x.id === id)), ui = useUI.getState()
  const [name, setName] = useState(p?.name ?? ''), [sure, setSure] = useState(false)
  if (!p) return null
  return (
    <form onSubmit={e => { e.preventDefault(); if (name.trim()) useLibrary.getState().edit(id, x => ({ ...x, name: name.trim() })); ui.set({ sheet: null }) }}>
      <Head title="Edit playlist" />
      <div className="field glass"><input aria-label="Playlist name" value={name} onChange={e => setName(e.target.value)} maxLength={120} /></div>
      {p.tracks.some(t => t.missing) && <Item icon="refresh" onClick={() => { useLibrary.getState().edit(id, x => ({ ...x, tracks: x.tracks.map(t => ({ ...t, missing: undefined })) })); ui.set({ sheet: null }); void matchPlaylist(id) }}>Try unmatched songs again</Item>}
      <Item icon="trash" danger onClick={() => { if (!sure) return setSure(true); useLibrary.getState().remove(id); ui.set({ sheet: null }); ui.back() }}>{sure ? `Press again to delete “${p.name}” from Raag` : 'Delete playlist'}</Item>
      <div className="sheet-actions"><button className="btn primary">Save name</button></div>
    </form>
  )
}

const NAPS = [15, 30, 45, 60]
function SleepTimer() {
  const sleep = usePlayer(s => s.sleep), ui = useUI.getState()
  const pick = (run: () => void, say: string) => () => { run(); ui.set({ sheet: null }); ui.say(say) }
  return (
    <>
      <Head title="Sleep timer" />
      <p className="note">{sleep === 'song' ? 'Stops when this song ends.' : sleep ? `Stops at ${new Date(sleep).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : 'The music fades out and stops by itself.'}</p>
      {NAPS.map(m => <Item key={m} icon="moon" onClick={pick(() => sleepIn(m), `Stopping in ${m} minutes`)}>{m === 60 ? '1 hour' : `${m} minutes`}</Item>)}
      <Item icon="moon" onClick={pick(sleepAfterSong, 'Stopping when this song ends')}>When this song ends</Item>
      {sleep !== null && <Item icon="close" onClick={pick(stayAwake, 'Sleep timer is off')}>Turn off the timer</Item>}
    </>
  )
}

/** Saves an audio file you have a link to. Streaming services are not files: their songs stay with them. */
function Download() {
  const [link, setLink] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const wifiOnly = useSettings(s => s.wifiDownloads), ui = useUI.getState()
  const get = async () => {
    setError('')
    let url: URL
    try { url = new URL(link.trim()) } catch { return setError('That is not a web address.') }
    if (url.protocol !== 'https:') return setError('The link has to start with https.')
    if (readLink(link) || /(^|\.)(youtube\.com|youtu\.be|spotify\.com|music\.apple\.com)$/.test(url.hostname) || /^music\.amazon\./.test(url.hostname)) return setError('That is a page on a streaming service, not a file. Use a direct link to an audio file you may keep.')
    setBusy(true)
    try {
      const r = await call<{ waiting?: boolean }>('download', { url: url.href, wifiOnly }, 900)
      ui.set({ sheet: null })
      ui.say(platform === 'android' ? (r?.waiting && wifiOnly && onMobileData() ? 'Waiting for Wi-Fi' : 'Downloading') : 'Saved to this device')
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={e => { e.preventDefault(); if (link.trim()) void get() }}>
      <Head title="Download from a link" />
      <label className="field-label" htmlFor="file-link">Paste a direct link to an audio file you may keep, such as an MP3 or FLAC</label>
      <div className="field glass"><Icon name="link" size={20} /><input id="file-link" value={link} onChange={e => setLink(e.target.value)} placeholder="https://" inputMode="url" autoComplete="off" spellCheck={false} />
        <button className="btn primary small" disabled={!link.trim() || busy}>{busy ? 'Saving' : 'Download'}</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

/* A playlist read from a service's own page, after you pressed Import there. */
on('service.import', (d: { service: Service; name: string; rows: { title: string; artist: string; album?: string; duration?: number }[] }) => {
  const list: ImportedList = { name: d.name || serviceName(d.service) + ' playlist', from: d.service, tracks: d.rows.map(r => importedTrack(d.service, r)) }
  useUI.setState({ sheet: { name: 'import', list }, full: false })
})
