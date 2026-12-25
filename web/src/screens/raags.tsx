import { useEffect, useState } from 'react'
import { Choice, cx, Empty, IconButton, Skeleton, useRemote } from '../components/bits'
import { Icon } from '../components/Icon'
import { CardRow, TrackList } from '../components/lists'
import { ytm } from '../lib/bridge'
import { archiveItem, raagRecordings } from '../lib/free'
import { currentPrahar, filmTracks, freeNames, inRaag, PRAHARS, praharOf, raagCard, type Prahar } from '../lib/prahar'
import type { Shelf, Track } from '../lib/types'
import { resolve } from '../store/matcher'
import { current, playAll, toggle, usePlayer } from '../store/player'
import { useUI } from '../store/ui'
import { Back } from './parts'

type Kind = 'films' | 'classical' | 'free'
const open = (p: Prahar) => useUI.getState().go({ name: 'raag', raag: p.raag })

async function classical(p: Prahar): Promise<Track[]> {
  const shelves = await ytm<Shelf[]>('search', { query: `Raag ${p.raag}`, filter: 'songs' })
  const tracks = inRaag(p, shelves.flatMap(s => s.items).map(i => i.track).filter((t): t is Track => !!t))
  if (!tracks.length) throw new Error(`YouTube Music has nothing for Raag ${p.raag} right now.`)
  return tracks
}

async function films(p: Prahar): Promise<Track[]> {
  const done = await Promise.allSettled(filmTracks(p).map(resolve))
  if (done.every(d => d.status === 'rejected')) throw (done[0] as PromiseRejectedResult).reason
  return done.flatMap(d => (d.status === 'fulfilled' && !d.value.missing ? [d.value] : []))
}

/** The current prahar. Changes by itself when the hour does, also after the app was away. */
export function usePrahar() {
  const [now, set] = useState(currentPrahar)
  useEffect(() => {
    const look = () => set(currentPrahar())
    const timer = setInterval(look, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look) }
  }, [])
  return now
}

function PlayRaag({ p, small }: { p: Prahar; small?: boolean }) {
  const [busy, setBusy] = useState(false)
  const play = async () => {
    setBusy(true)
    try { playAll(await classical(p), 0, raagCard(p), false) } catch (e) { useUI.getState().say((e as Error).message) } finally { setBusy(false) }
  }
  return small
    ? <IconButton label={`Play Raag ${p.raag}`} icon="play" size={20} className={cx('raag-play', busy && 'busy')} disabled={busy} onClick={play} />
    : <button type="button" className={cx('play accent', busy && 'busy')} aria-label={`Play Raag ${p.raag}`} disabled={busy} onClick={play}><Icon name="play" size={26} /></button>
}

const Deva = ({ p }: { p: Prahar }) => <span className="hour-deva" lang="hi" aria-hidden style={{ '--n': [...new Intl.Segmenter('hi').segment(p.deva)].length } as React.CSSProperties}>{p.deva}</span>

export function RaagOfTheHour() {
  const p = usePrahar()
  return (
    <section className="hour glass">
      <Deva p={p} />
      <button type="button" className="hour-open" onClick={() => useUI.getState().go({ name: 'day' })}>
        <span>{p.greeting}. This is the hour of</span><strong>Raag {p.raag}</strong><span>{p.mood}</span><em>See the whole day</em>
      </button>
      <PlayRaag p={p} />
    </section>
  )
}

export function DayPage() {
  const now = usePrahar()
  return (
    <div className="screen">
      <Back title="The day in raags" />
      <p className="note">In North Indian classical music, many raags belong to a time of day. These eight follow the clock from sunrise to the hours before dawn.</p>
      <ol className="day">{[...PRAHARS.slice(2), ...PRAHARS.slice(0, 2)].map(p => (
        <li key={p.raag} className={cx('day-raag', p === now && 'glass now')} style={{ '--w': p.warm + '%' } as React.CSSProperties}>
          <button type="button" className="day-open" aria-current={p === now ? 'time' : undefined} onClick={() => open(p)}>
            <i aria-hidden />
            <span className="day-hours">{p === now ? `Now, ${p.hours}` : p.hours}</span>
            <span className="day-name">{p.raag} <span lang="hi">{p.deva}</span></span>
            <span className="day-mood">{p.mood}</span>
          </button>
          <PlayRaag p={p} small />
        </li>
      ))}</ol>
    </div>
  )
}

export function RaagPage({ raag }: { raag: string }) {
  const p = praharOf(raag) ?? currentPrahar()
  const [kind, setKind] = useState<Kind>('films')
  const r = useRemote(kind === 'free' ? null : `raag:${kind}:${p.raag}`, () => (kind === 'films' ? films(p) : classical(p)))
  const found = useRemote(kind === 'free' ? 'raag:free:' + p.raag : null, () => raagRecordings(freeNames(p)))
  const tracks = r.data ?? [], card = raagCard(p)
  const here = usePlayer(s => { const id = current(s)?.id; return !!id && tracks.some(t => t.id === id) }), playing = usePlayer(s => s.status === 'playing') && here
  const playFirst = () => archiveItem(found.data![0].id.slice(5)).then(c => playAll(c.tracks, 0, found.data![0], false)).catch(e => useUI.getState().say(e.message))
  return (
    <div className="screen">
      <Back />
      <header className="hour raag-head glass">
        <Deva p={p} />
        <div><p>{p.hours}</p><h1>Raag {p.raag}</h1><p>{p.mood}</p></div>
        <button type="button" className="play accent" aria-label={playing ? 'Pause' : `Play Raag ${p.raag}`} disabled={kind === 'free' ? !found.data?.length : !tracks.length} onClick={() => (here ? toggle() : kind === 'free' ? playFirst() : playAll(tracks, 0, card, false))}><Icon name={playing ? 'pause' : 'play'} size={26} /></button>
      </header>
      <dl className="raag-notes"><div><dt>Why this hour</dt><dd>{p.why}</dd></div><div><dt>What to listen for</dt><dd>{p.hear}</dd></div></dl>
      <Choice<Kind> label="Kind of songs" value={kind} options={[['films', 'Film songs'], ['classical', 'Classical'], ['free', 'Free']]} onChange={setKind} />
      {kind === 'free' ? found.data ? found.data.length
        ? <><div className="cards-col">{found.data.map(c => <CardRow key={c.id} card={c} />)}</div><p className="note">Recordings from the Internet Archive. They play without an account or ads, and go on in the background. The Archive can be slow, so they may take a while to start.</p></>
        : <Empty icon="search" title={`No free recordings of Raag ${p.raag} right now`}>Try Classical instead.</Empty>
        : found.error ? <Empty icon="radio" title="The recordings did not load" action={<button className="btn" onClick={found.retry}>Try again</button>}>{found.error}</Empty> : <Skeleton rows={4} />
      : r.data ? tracks.length
        ? <><TrackList tracks={tracks} from={card} sub={kind === 'films' ? t => `${t.album}, sung by ${t.artist}` : undefined} />{kind === 'films' && <p className="note">These songs are based on Raag {p.raag}. Film songs often add notes from outside the raag.</p>}</>
        : <Empty icon="search" title="YouTube Music has none of these songs right now">Try Classical instead.</Empty>
        : r.error ? <Empty icon="radio" title="The songs did not load" action={<button className="btn" onClick={r.retry}>Try again</button>}>{r.error}</Empty> : <Skeleton rows={4} />}
    </div>
  )
}
