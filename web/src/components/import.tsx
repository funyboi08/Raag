import { useEffect, useRef, useState } from 'react'
import { call, ytm } from '../lib/bridge'
import { parseApplePage, parseListFile, parseSpotifyEmbed, readLink } from '../lib/importers'
import { plural } from '../lib/text'
import type { Collection, ImportedList, Track } from '../lib/types'
import { useLibrary } from '../store/library'
import { matchPlaylist } from '../store/matcher'
import { useUI } from '../store/ui'
import { Art } from './bits'
import { Icon } from './Icon'
import { Head, Item, openService, SERVICES, serviceName } from './sheets'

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

export function Import({ list: given }: { list?: ImportedList }) {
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
