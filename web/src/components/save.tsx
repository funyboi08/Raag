import { useRef, useState } from 'react'
import { call, platform } from '../lib/bridge'
import { away } from '../lib/online'
import { plural } from '../lib/text'
import type { Track } from '../lib/types'
import { useLibrary } from '../store/library'
import { download, downloadable, dropDownloads, isDownloaded, stopDownloads, thisDevice, useDownloads } from '../store/downloads'
import { copyOf, nameOf } from '../store/offline'
import { useUI, type Sheet } from '../store/ui'
import { copies, putOnYouTube } from '../store/youtube'
import { useAbout } from '../store/settings'
import { signIn } from '../screens/parts'
import { IconButton } from './bits'
import { Icon } from './Icon'

type Asked = Omit<Extract<Sheet, { name: 'save' }>, 'name'>
const say = (text: string) => useUI.getState().say(text)
const close = () => useUI.getState().set({ sheet: null })
const phone = platform === 'android'

/** What is here, what can be downloaded in Raag, and what needs an account with Premium first. */
function sort(tracks: Track[]) {
  const here = tracks.filter(t => t.localId || isDownloaded(t) || (t.videoId && copyOf(t))), have = new Set(here)
  return { here, free: tracks.filter(t => !have.has(t) && downloadable(t)), theirs: tracks.filter(t => !have.has(t) && t.videoId && !downloadable(t)) }
}

/** The Download button. Free songs come right away, and with Premium so do YouTube Music's. Anything else needs a word or two first. */
export function askDownload(asked: Asked) {
  const { free, theirs } = sort(asked.tracks), { ready, failed } = useUI.getState().account
  // Right after opening, YouTube Music has not said yet what this account may do. Raag waits for that instead of guessing.
  if (theirs.length && !ready && !failed && !away()) {
    say('One moment, YouTube Music is still opening')
    const off = useUI.subscribe(s => { if (s.account.ready || s.account.failed) { off(); clearTimeout(end); askDownload(asked) } }), end = setTimeout(off, 60_000)
    return
  }
  if (!free.length || theirs.length) return useUI.getState().set({ sheet: { name: 'save', ...asked } })
  const n = download(free), { wait } = useDownloads.getState()
  say(!n ? `${asked.tracks.length === 1 ? `“${asked.title}” is` : 'These songs are'} saved on this ${thisDevice}` : wait === 'wifi' ? 'Waiting for Wi-Fi' : wait === 'away' ? 'Starts when you are back online' : n === 1 && asked.tracks.length === 1 ? `Downloading “${asked.title}”` : `Downloading ${plural(n, 'song')}`)
}

export function Save({ title, tracks, page, playlistId }: Asked) {
  useLibrary(s => s.kept); useUI(s => s.account.keeps)
  const { here, free, theirs } = sort(tracks), drop = here.filter(t => !t.localId && isDownloaded(t))
  const signedIn = useUI(s => s.account.signedIn), ytmApp = useAbout(s => s.ytmApp), copy = copies.of(playlistId)
  const [put, setPut] = useState<number>(), [error, setError] = useState(''), shown = useRef(true)
  const open = (where: object) => call('ytm.app', where).then(close, (e: Error) => setError(e.message))
  const mac = phone ? '' : ' If Safari does not offer it, use Chrome.'
  const place = phone ? 'the YouTube Music app' : 'YouTube Music’s website'
  const send = async () => {
    setError(''); setPut(0)
    try {
      const id = await putOnYouTube(title, theirs, copy, id => copies.keep(playlistId, id), n => setPut(n))
      // Someone who has moved on does not want another app in front of them.
      if (shown.current && useUI.getState().sheet?.name === 'save') await open({ list: id }); else say(`“${title}” is in YouTube Music now`)
    } catch (e) { setError((e as Error).message); say((e as Error).message) } finally { setPut(undefined) }
  }
  return (
    <>
      <header className="sheet-head"><h2>Download</h2><IconButton label="Close" icon="close" size={20} onClick={() => { shown.current = false; close() }} /></header>
      {!tracks.length && <p className="note">There are no songs to download yet.</p>}
      {free.length > 0 && <><p className="note">Raag can save {theirs.length || here.length ? `${plural(free.length, 'song')} from this list` : plural(free.length, 'song')} on this {thisDevice}, to play without internet.</p>
        <div className="sheet-actions"><button type="button" className="btn primary" onClick={() => { close(); askDownload({ title, tracks: free }) }}>Download {plural(free.length, 'song')}</button></div></>}
      {theirs.length > 0 && <section aria-label="YouTube Music">
        <h3 className="field-label">{plural(theirs.length, 'song')} from YouTube Music</h3>
        <p className="note">{signedIn ? 'This account has no YouTube Premium, and YouTube allows downloads only with it. With Premium, songs download right here in Raag.' : `Sign in to a YouTube Music account with Premium, and ${theirs.length === 1 ? 'this song downloads' : 'these download'} right here in Raag.`} {!signedIn ? '' : page ? `If another account of yours has Premium, open ${tracks.length === 1 ? 'the song' : 'the list'} in ${place} and press Download there.${mac}`
          : `Raag can also put ${theirs.length === 1 ? 'it' : 'them'} in a private playlist in your YouTube Music.${mac}`}</p>
        {put !== undefined && <div className="progress glass" role="status"><span>{put ? `${put.toLocaleString()} of ${plural(theirs.length, 'song')} are there` : 'Making the playlist'}</span><i style={{ transform: `scaleX(${put / theirs.length})` }} /></div>}
        <div className="sheet-actions">
          {signedIn && page ? <button type="button" className={free.length ? 'btn' : 'btn primary'} onClick={() => void open(page)}>Open in {place}</button>
            : signedIn ? <button type="button" className={free.length ? 'btn' : 'btn primary'} disabled={put !== undefined} onClick={() => void send()}>{put !== undefined ? 'Adding songs' : copy ? 'Update it and open it' : 'Make the playlist and open it'}</button>
              : <button type="button" className="btn primary" onClick={() => { close(); signIn() }}>Sign in to YouTube Music</button>}
        </div>
        {phone && signedIn && !ytmApp && <p className="note">The YouTube Music app is not on this phone yet.</p>}
      </section>}
      {here.length > 0 && <p className="note">{here.length === tracks.length ? (here.length === 1 ? 'This song is' : `All ${plural(here.length, 'song')} are`) : `${plural(here.length, 'song')} ${here.length === 1 ? 'is' : 'are'}`} on this {thisDevice} already.</p>}
      {drop.length > 0 && <button type="button" className="menu-item danger" onClick={() => { dropDownloads(drop); close(); say('Removed from this ' + thisDevice) }}><Icon name="trash" size={21} />Remove {plural(drop.length, 'download')}</button>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

/** The button on a playlist's or album's page. */
export function DownloadButton(asked: Asked) {
  const all = useLibrary(s => asked.tracks.length > 0 && asked.tracks.every(t => !!t.localId || isDownloaded(t, s.kept)))
  return <IconButton label={all ? 'Downloaded' : 'Download'} icon="download" size={22} className={all ? 'lit' : undefined} disabled={!asked.tracks.length} onClick={() => askDownload(asked)} />
}

/** How far the downloads of this page are, or all of them. */
export function Coming({ tracks }: { tracks?: Track[] }) {
  const { list, part, wait } = useDownloads(), total = useRef(0)
  // What was only played comes quietly.
  const asked = list.filter(t => !t.quiet), ours = tracks && asked.length ? new Set(tracks.map(nameOf)) : undefined, left = ours ? asked.filter(t => ours.has(nameOf(t))) : asked
  total.current = left.length ? Math.max(total.current, left.length) : 0
  if (!left.length) return null
  const first = nameOf(left[0]) === nameOf(list[0]) ? part : 0
  return (
    <div className="progress glass" role="status"><Icon name="download" size={18} /><span>{wait === 'wifi' ? `Waiting for Wi-Fi. ${plural(left.length, 'song')} to download.` : wait === 'away' ? `Goes on when you are back online. ${plural(left.length, 'song')} to download.` : left.length === 1 ? `Downloading “${left[0].title}”` : `Downloading. ${left.length.toLocaleString()} songs to go.`}</span>
      <button type="button" className="text-btn stop" onClick={() => stopDownloads(left)}>Stop</button><i style={{ transform: `scaleX(${(total.current - left.length + first) / total.current})` }} /></div>
  )
}
