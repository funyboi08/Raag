import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, on, platform, ytm } from '../lib/bridge'
import { draggable, heading, phone, Slide, stretch } from '../lib/motion'
import { isLive } from '../lib/free'
import { importedTrack, readLink } from '../lib/importers'
import { later } from '../lib/later'
import type { Card, Collection, ImportedList, Service, Track } from '../lib/types'
import { useLibrary } from '../store/library'
import { matchPlaylist } from '../store/matcher'
import { downloadable, dropDownloads, isDownloaded, stopDownloads, thisDevice, useDownloads } from '../store/downloads'
import { copyOf } from '../store/offline'
import { lessLike, playNext, playSong, sleepAfterSong, sleepIn, stayAwake, usePlayer } from '../store/player'
import { onMobileData, useSettings } from '../store/settings'
import { useUI, type Sheet } from '../store/ui'
import { addOnYouTube, stillThere, takeOffYouTube } from '../store/youtube'
import { Art, askAgain, changeRemote, IconButton, useRemote } from './bits'
import { Icon } from './Icon'
import { askDownload, Save } from './save'

export const SERVICES: { id: Exclude<Service, 'file'>; name: string; color: string }[] = [
  { id: 'ytmusic', name: 'YouTube Music', color: '#D8343F' },
  { id: 'spotify', name: 'Spotify', color: '#2E9E5B' },
  { id: 'apple', name: 'Apple Music', color: '#E04F6F' },
  { id: 'amazon', name: 'Amazon Music', color: '#2C8FB8' },
]
export const serviceName = (id: string) => SERVICES.find(s => s.id === id)?.name ?? (id === 'file' ? 'a file' : id === 'free' ? 'free music' : 'Raag')

const Import = later(() => import('./import').then(m => m.Import))
const Devices = later(() => import('./devices').then(m => m.Devices))
const AddSongs = later(() => import('./addSongs').then(m => m.AddSongs))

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
        {shown.name === 'save' && <Save {...shown} />}
        {shown.name === 'addSongs' && <AddSongs key={shown.id} {...shown} />}
        {shown.name === 'sleep' && <SleepTimer />}
        {shown.name === 'download' && <Download />}
        {shown.name === 'devices' && <><Head title="Devices" /><Devices /></>}
      </div>
    </div>
  )
}

export function Head({ title }: { title: string }) {
  return <header className="sheet-head"><h2>{title}</h2><IconButton label="Close" icon="close" size={20} onClick={() => useUI.getState().set({ sheet: null })} /></header>
}

export function Item({ icon, children, onClick, danger }: { icon: string; children: React.ReactNode; onClick(): void; danger?: boolean }) {
  return <button type="button" className={'menu-item' + (danger ? ' danger' : '')} onClick={onClick}><Icon name={icon} size={21} />{children}</button>
}

export const openService = (service: Service) => call('service.open', { service }).catch(e => useUI.getState().say(e.message))

function TrackMenu({ track, playlistId, youtube, index }: { track: Track; playlistId?: string; youtube?: { id: string; title: string }; index?: number }) {
  const ui = useUI.getState(), close = () => ui.set({ sheet: null })
  const liked = useLibrary(s => s.liked.some(t => t.id === track.id)), smart = useSettings(s => s.smart)
  const here = useLibrary(s => isDownloaded(track, s.kept)), coming = useDownloads(s => s.list.some(t => t.id === track.id))
  const premium = useUI(s => !!s.account.keeps), act = (fn: () => void) => () => { close(); fn() }
  const list = useLibrary(s => s.playlists.find(p => p.id === playlistId))
  const takeOut = () => {
    if (list) { useLibrary.getState().edit(list.id, p => ({ ...p, tracks: p.tracks.filter((_, i) => i !== index) })); return ui.say(`Removed from ${list.name}`) }
    const { id, title } = youtube!
    takeOffYouTube(id, track).then(() => {
      changeRemote<Collection>('coll:' + id, c => ({ ...c, tracks: stillThere(c.tracks) }))
      ui.say(`Removed from ${title} on YouTube Music`)
      askAgain('coll:' + id)
    }, (e: Error) => ui.say(e.message))
  }
  return (
    <>
      <div className="preview slim"><Art url={track.art} seed={track.title} px={56} /><div><h3>{track.title}</h3><p>{track.artist}</p></div><IconButton label="Close" icon="close" size={20} onClick={close} /></div>
      <Item icon={liked ? 'heartOn' : 'heart'} onClick={act(() => ui.say(useLibrary.getState().like(track) ? 'Added to liked songs' : 'Removed from liked songs'))}>{liked ? 'Remove from liked songs' : 'Add to liked songs'}</Item>
      <Item icon="plus" onClick={() => ui.set({ sheet: { name: 'addTo', tracks: [track] } })}>Add to playlist</Item>
      {((list && index !== undefined) || (youtube && track.spot)) && <Item icon="trash" danger onClick={act(takeOut)}>Remove from this playlist</Item>}
      <Item icon="queue" onClick={act(() => { playNext(track); ui.say('Playing next') })}>Play next</Item>
      {(track.videoId || track.free?.startsWith('audius:')) && <Item icon="radio" onClick={act(() => void playSong(track))}>Play songs like this</Item>}
      {smart && !isLive(track) && <Item icon="less" onClick={act(() => { lessLike(track); ui.say('Raag will choose less like this') })}>Less like this</Item>}
      {downloadable(track, premium) && (here ? <Item icon="trash" onClick={act(() => { dropDownloads([track]); ui.say('Removed from this ' + thisDevice) })}>Remove download</Item>
        : coming ? <Item icon="close" onClick={act(() => stopDownloads([track]))}>Stop downloading</Item> : <Item icon="download" onClick={act(() => askDownload({ title: track.title, tracks: [track] }))}>Download</Item>)}
      {track.videoId && !downloadable(track, premium) && !copyOf(track) && <Item icon="download" onClick={act(() => askDownload({ title: track.title, tracks: [track], page: { videoId: track.videoId! } }))}>Download</Item>}
      {track.albumId && <Item icon="library" onClick={() => ui.go({ name: 'collection', id: track.albumId!, kind: 'album', title: track.album ?? 'Album', art: track.art })}>Go to album</Item>}
      {track.artistId && <Item icon="user" onClick={() => ui.go({ name: 'collection', id: track.artistId!, kind: 'artist', title: track.artist })}>Go to artist</Item>}
      {track.missing && <Item icon="search" onClick={act(() => ui.set({ stack: [{ route: { name: 'search' }, top: 0 }] }))}>Search for it yourself</Item>}
    </>
  )
}

function AddTo({ tracks }: { tracks: Track[] }) {
  const playlists = useLibrary(s => s.playlists), signedIn = useUI(s => s.account.signedIn), ui = useUI.getState()
  const theirs = tracks.some(t => t.videoId), remote = useRemote(signedIn && theirs ? 'library' : null, () => ytm<Card[]>('library'))
  // The ones this account made. If YouTube Music no longer says which those are, all but the ones it fills by itself.
  const lists = remote.data?.some(c => c.own) ? remote.data.filter(c => c.own) : remote.data?.filter(c => !/^VL(LM|SE|RD)/.test(c.id)) ?? []
  const send = async (c: Card) => {
    ui.set({ sheet: null })
    if (tracks.length > 50) ui.say(`Adding to ${c.title}`)
    try { const n = await addOnYouTube(c.id, tracks); ui.say(n ? `Added to ${c.title} on YouTube Music` : `Already in ${c.title}`); askAgain('coll:' + c.id) } catch (e) { ui.say((e as Error).message) }
  }
  return (
    <>
      <Head title="Add to playlist" />
      <Item icon="plus" onClick={() => ui.set({ sheet: { name: 'newPlaylist', tracks } })}>New playlist</Item>
      <div className="sheet-scroll">{playlists.map(p => (
        <button key={p.id} type="button" className="menu-item" onClick={() => { const n = useLibrary.getState().addTo(p.id, tracks); ui.set({ sheet: null }); ui.say(n ? `Added to ${p.name}` : `Already in ${p.name}`) }}>
          <Art url={p.art ?? p.tracks[0]?.art} seed={p.name} px={40} />{p.name}</button>))}
        {lists.length > 0 && <h3 className="field-label">On YouTube Music</h3>}
        {lists.map(c => <button key={c.id} type="button" className="menu-item" onClick={() => void send(c)}><Art url={c.art} seed={c.title} px={40} />{c.title}</button>)}
      </div>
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
