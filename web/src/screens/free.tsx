import { Skeleton, useRemote } from '../components/bits'
import { Rail, ShelfView, Tile } from '../components/lists'
import { audiusPopular, concerts, oldMasters, raagRecordings, smallLabels, songShelf, stationTracks } from '../lib/free'
import { freeNames } from '../lib/prahar'
import type { Card, Shelf } from '../lib/types'
import { playAll } from '../store/player'
import { useUI } from '../store/ui'
import { Back } from './parts'
import { usePrahar } from './raags'

/** Next and Previous move between the stations. */
export const Stations = () => <Rail>{stationTracks.map((t, i) => <Tile key={t.id} card={{ kind: 'song', id: t.id, title: t.title, subtitle: t.artist, track: t }} onPress={() => playAll(stationTracks, i, undefined, false)} />)}</Rail>

/** The way in from Home. */
export function FreeOnHome() {
  return (
    <section className="shelf">
      <div className="shelf-head"><h2>Free live radio</h2><button type="button" className="text-btn" onClick={() => useUI.getState().go({ name: 'free' })}>All free music</button></div>
      <Stations />
    </section>
  )
}

function FreeShelf({ id, title, load }: { id: string; title: string; load(): Promise<Shelf> }) {
  const r = useRemote('free:' + id, load)
  if (r.data) return r.data.items.length ? <ShelfView shelf={r.data} /> : null
  return r.error
    ? <section className="shelf"><h2>{title}</h2><p className="quiet">{r.error} <button type="button" className="text-btn" onClick={r.retry}>Try again</button></p></section>
    : <section className="shelf"><h2>{title}</h2><Skeleton tiles /></section>
}

const cards = (title: string, find: () => Promise<Card[]>) => ({ title, load: async (): Promise<Shelf> => ({ title, layout: 'cards', items: await find() }) })
const songs = (title: string, genre?: string) => ({ title, load: async () => songShelf(title, (await audiusPopular(genre)).slice(0, 24)) })

export function FreeMusic() {
  const p = usePrahar()
  return (
    <>
      <p className="note">Plays without an account, and goes on when you leave Raag or turn the screen off. Songs and recordings have no ads. Radio stations may have their own.</p>
      <section className="shelf"><h2>Live radio</h2><Stations /></section>
      <FreeShelf id="week" {...songs('Popular on Audius this week')} />
      <FreeShelf id="lofi" {...songs('Lo-fi to work or rest to', 'Lo-Fi')} />
      <FreeShelf key={p.raag} id={'raag:' + p.raag} {...cards(`Raag ${p.raag}, for this hour`, () => raagRecordings(freeNames(p)))} />
      <FreeShelf id="masters" {...cards('Classical singers and players', oldMasters)} />
      <FreeShelf id="labels" {...cards('Albums from small labels', smallLabels)} />
      <FreeShelf id="concerts" {...cards('Live concerts', concerts)} />
      <p className="note">Songs are from Audius, where artists share their own music. Recordings are from the Internet Archive, with a licence that allows sharing. Its server can be slow, so those may take a while to start. Radio is from All India Radio and Radio Paradise.</p>
    </>
  )
}

export const FreePage = () => <div className="screen"><Back title="Free music" /><FreeMusic /></div>
