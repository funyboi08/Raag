import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Choice, cx, Empty, forgetRemote, IconButton } from '../components/bits'
import { Icon } from '../components/Icon'
import { TrackList } from '../components/lists'
import { Coming } from '../components/save'
import { SERVICES } from '../components/sheets'
import { call, platform, ytm } from '../lib/bridge'
import { drawn } from '../lib/cover'
import { lastHome } from '../lib/lastHome'
import { pages } from '../lib/pages'
import { plural } from '../lib/text'
import { dropDownloads, keeps, stopDownloads, useDownloads } from '../store/downloads'
import { useLibrary } from '../store/library'
import { current, usePlayer } from '../store/player'
import { useLink, useOutputs } from '../store/link'
import { forgetTaste, useTaste } from '../store/taste'
import { change, onMobileData, useAbout, useSettings, type Quality, type Settings } from '../store/settings'
import { useUI } from '../store/ui'
import { AddFolder, Back, signIn } from './parts'

const say = (e: Error) => useUI.getState().say(e.message)
const phone = platform === 'android'

function Switch({ title, children, on, set, disabled }: { title: string; children: ReactNode; on: boolean; set(on: boolean): void; disabled?: boolean }) {
  return <label className="switch"><span><b>{title}</b><small>{children}</small></span><input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={e => set(e.target.checked)} /></label>
}

function Go({ title, children, onClick, icon = 'right' }: { title: string; children?: ReactNode; onClick(): void; icon?: string }) {
  return <button type="button" className="switch" onClick={onClick}><span><b>{title}</b>{children && <small>{children}</small>}</span><Icon name={icon} size={20} /></button>
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="settings glass"><h2>{title}</h2>{children}</section>
}

const THEMES = [['system', 'Device'], ['light', 'Light'], ['dark', 'Dark']] as const
const GLASS = [['auto', 'Automatic'], ['full', 'Full blur'], ['simple', 'No blur']] as const
const QUALITY = [['auto', 'Automatic'], ['low', 'Low'], ['high', 'High']] as const
const MEANS: Record<Quality, string> = {
  auto: 'Adjusts to your connection.',
  low: 'Uses about half the data.',
  high: 'The best your account allows: 256 kb/s with YouTube Premium. Without Premium it is the same as Automatic.',
}

/** What YouTube Music is really sending, so the choice above can be checked. */
function Streaming() {
  const [on, id] = usePlayer(useShallow(s => [s.status === 'playing', current(s)?.videoId]))
  const [now, setNow] = useState<{ codec: string; kbps: number } | null>(null)
  useEffect(() => {
    setNow(null)
    if (!on || !id) return
    let t = 0
    // The player has nothing to report while it loads or shows an ad.
    const look = () => { t = window.setTimeout(() => void ytm('streaming').then(r => { if (r) setNow(r); else look() }, look), 1200) }
    look()
    return () => clearTimeout(t)
  }, [on, id])
  return now && <p className="note">Playing now: {now.codec}, about {now.kbps} kb/s.</p>
}

function PlayingOn() {
  const names = useOutputs(useShallow(s => s.list.filter(o => o.on).map(o => o.name)))
  return <>{names.length ? `Playing on ${names.join(' and ')}` : 'Choose where the music plays'}</>
}

function Others() {
  const looking = useSettings(s => s.link), names = useLink(useShallow(s => s.list.filter(d => d.on).map(d => d.name)))
  return <>{names.length ? `Connected to ${names.join(' and ')}` : looking ? 'No other device is connected' : phone ? 'Play together with your Mac, or pick up where it stopped' : 'Play together with your phone, or pick up where it stopped'}</>
}

export function SettingsPage() {
  const [coming, wait] = useDownloads(useShallow(d => [d.list.filter(t => t.quiet).length, d.wait]))
  const s = useSettings(), a = useUI(u => u.account), about = useAbout(), [autoplay, sleep] = usePlayer(useShallow(p => [p.autoplay, p.sleep]))
  const signOut = async () => { try { await call('ytm.signOut'); lastHome.drop(); forgetRemote(); useUI.getState().say('Signed out of YouTube Music on this device') } catch (e) { say(e as Error) } }
  const quality = (key: 'wifi' | 'mobile') => (v: Quality) => { change({ [key]: v } as Partial<Settings>); if ((key === 'mobile') === onMobileData() && current()?.videoId) useUI.getState().say('Starts with the next song') }
  const ui = useUI.getState()
  return (
    <div className="screen narrow">
      <Back title="Settings" />
      <section className="account main glass">
        {a.photo ? <img className="face" src={drawn(a.photo)} alt="" /> : <span className="service-dot" style={{ background: SERVICES[0].color }} />}
        <div><h3>{a.signedIn && a.name ? a.name : 'YouTube Music'}</h3><p>{a.signedIn ? 'Signed in to YouTube Music. Search, your library and playback use this account.' : 'Plays everything in Raag. Sign in to use your library and your Premium subscription.'}</p></div>
        {a.signedIn ? <button className="btn" onClick={signOut}>Sign out</button> : <button className="btn primary" onClick={signIn}>Sign in</button>}
      </section>

      <Group title="Appearance">
        <div className="setting"><b>Theme</b><Choice label="Theme" value={s.theme} options={THEMES} onChange={theme => change({ theme })} /></div>
        <div className="setting"><b>Glass</b><Choice label="Glass" value={s.glass} options={GLASS} onChange={glass => change({ glass })} />
          <small>{{ auto: phone ? 'Glass without a live blur, so everything moves smoothly.' : 'Blurs what is behind the glass, unless this device cannot keep up.', full: 'Always blurs what is behind the glass.', simple: 'Uses the least power.' }[s.glass]}</small></div>
      </Group>

      <Group title="Audio quality">
        <div className="setting"><b>{phone ? 'On Wi-Fi' : 'Streaming'}</b><Choice label={phone ? 'Quality on Wi-Fi' : 'Streaming quality'} value={s.wifi} options={QUALITY} onChange={quality('wifi')} /><small>{MEANS[s.wifi]}</small></div>
        {phone && <div className="setting"><b>On mobile data</b><Choice label="Quality on mobile data" value={s.saver ? 'low' : s.mobile} options={QUALITY} onChange={v => { change({ saver: false }); quality('mobile')(v) }} /><small>{s.saver ? 'Low, because data saver is on.' : MEANS[s.mobile]}</small></div>}
        <Streaming />
        {about.equaliser && <Go title="Equaliser" onClick={() => call('equaliser').catch(say)}>Opens your phone’s own sound settings</Go>}
      </Group>

      <Group title="Playback">
        <Switch title="Keep playing" on={autoplay} set={v => usePlayer.setState({ autoplay: v })}>When a queue ends, continue with similar songs</Switch>
        <Switch title="Smart next song" on={s.smart} disabled={!autoplay} set={smart => change({ smart })}>{autoplay ? 'Choose those songs by what you finish, skip and like' : 'Works when Keep playing is on'}</Switch>
        <Taste />
        <Switch title="Play saved copies" on={s.savedCopies} set={savedCopies => change({ savedCopies })}>When a song is also saved on this {phone ? 'phone' : 'Mac'}, play that copy. It uses no data{phone && ' and keeps playing in the background'}.</Switch>
        {phone && <p className="note">{a.premium
          ? 'Your account has YouTube Premium, so its songs keep playing when you leave Raag or turn the screen off.'
          : 'YouTube Music stops a song when you leave Raag, unless your account has YouTube Premium. Songs saved on this phone always keep playing.'}</p>}
        <Go title="Sleep timer" onClick={() => ui.set({ sheet: { name: 'sleep' } })}>{sleep === 'song' ? 'Stops when this song ends' : sleep ? `Stops at ${new Date(sleep).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Off'}</Go>
        <Go title="YouTube Music player" onClick={() => call('ytm.show', { signIn: false }).catch(say)}>Shows the page that plays your music, with videos</Go>
      </Group>

      <Group title="Devices">
        <Go title="Speakers and headphones" onClick={() => ui.set({ sheet: { name: 'devices' } })}><PlayingOn /></Go>
        <Go title="Your other devices" onClick={() => ui.set({ sheet: { name: 'devices' } })}><Others /></Go>
      </Group>

      <Group title={phone ? 'Data and downloads' : 'Downloads'}>
        {phone && <Switch title="Data saver" on={s.saver} set={saver => change({ saver })}>On mobile data, use low quality audio and smaller covers</Switch>}
        {phone && <Switch title="Download on Wi-Fi only" on={s.wifiDownloads} set={wifiDownloads => change({ wifiDownloads })}>Downloads wait until you are on Wi-Fi</Switch>}
        <Switch title="Cache songs you play" on={a.keeps ? s.keepPlayed : false} disabled={!a.keeps} set={keepPlayed => change({ keepPlayed })}>{a.keeps ? `Once you have listened to a song from YouTube Music it stays on this ${phone ? 'phone' : 'Mac'}, and then plays at once and without internet. It is not listed under Downloads${coming ? `. ${plural(coming, 'song')} still to come${wait === 'wifi' ? ', waiting for Wi-Fi' : wait === 'away' ? ', waiting for internet' : ''}` : ''}` : 'For songs from YouTube Music. It needs an account with YouTube Premium. Free songs are always kept'}</Switch>
        <Go title="Downloads" onClick={() => ui.go({ name: 'downloads' })}>Music saved on this device</Go>
      </Group>

      <Storage />

      <Group title="More">
        <Go title="Other services" onClick={() => ui.go({ name: 'accounts' })}>Spotify, Apple Music and Amazon Music</Go>
        <Go title="Import a playlist" onClick={() => ui.set({ sheet: { name: 'import' } })}>From a link, a file or another service</Go>
      </Group>
      <p className="credits">Raag {about.version}. Raag never sees your passwords: you type them on each service’s own page. Interface inspired by “Spotify Liquid glass UI” by mehdi on Figma Community, CC BY 4.0. Raag is not affiliated with any of these services.</p>
    </div>
  )
}

const size = (bytes: number) => (bytes < 1e6 ? 'Less than 1 MB' : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`)

/** Asks once more before it deletes anything, and forgets the question after a few seconds. */
function Clear({ title, children, sure, none, word = 'Clear', run }: { title: string; children: string; sure: string; none?: boolean; word?: string; run(): Promise<void> | void }) {
  const [step, setStep] = useState<'' | 'sure' | 'busy'>('')
  useEffect(() => { if (step !== 'sure') return; const t = setTimeout(() => setStep(''), 6000); return () => clearTimeout(t) }, [step])
  const press = async () => { if (step !== 'sure') return setStep('sure'); setStep('busy'); await run(); setStep('') }
  return <div className="switch"><span><b>{title}</b><small role={step === 'sure' ? 'alert' : undefined}>{step === 'sure' ? sure : children}</small></span><button className={cx('btn small', step === 'sure' && 'primary')} aria-label={word === 'Clear' ? `Clear ${title.toLowerCase()}` : title} disabled={none || step === 'busy'} onClick={press}>{step === 'busy' ? 'Clearing' : step === 'sure' ? 'Delete' : word}</button></div>
}

function Taste() {
  const n = useTaste(s => s.heard.length)
  return <Clear title="Forget my taste" word="Forget" none={!n} sure="Press again to delete what Raag has learned from your listening. Your library stays." run={() => { forgetTaste(); useUI.getState().say('Forgotten. Your library is untouched') }}>{n ? `Learned from ${plural(n, 'play')}. It stays on this ${phone ? 'phone' : 'Mac'}` : `Nothing learned yet. It stays on this ${phone ? 'phone' : 'Mac'}`}</Clear>
}

function Storage() {
  const [sizes, setSizes] = useState<{ songs: number; pages: number }>(), kept = useLibrary(s => s.kept.length), asked = useLibrary(s => s.kept.filter(t => t.saved).length), theirs = useLibrary(s => s.kept.some(t => !t.free))
  const look = async () => { try { const [shell, own, page] = await Promise.all([call<{ songs: number; pages: number }>('cache.size'), pages.size(), theirs ? ytm<number>('room').catch(() => 0) : 0]); setSizes({ songs: shell.songs + page, pages: shell.pages + own }) } catch { /* The sizes are a nicety. */ } }
  useEffect(() => { void look() }, [kept, theirs])
  const clear = async (what: 'songs' | 'pages') => {
    try {
      await call('cache.clear', { what })
      if (what === 'songs') { stopDownloads(); dropDownloads(useLibrary.getState().kept); useLibrary.setState({ kept: [] }) }
      else { lastHome.drop(); forgetRemote() }
      await look()
      useUI.getState().say('Cleared. Your library and your own files are untouched')
    } catch (e) { say(e as Error) }
  }
  return (
    <Group title="Storage">
      <Clear title="Saved songs" sure={!kept ? 'Press again to delete the songs that were not saved completely.' : kept === 1 ? 'Press again to delete the saved song. It needs internet again after that.' : `Press again to delete all ${kept} saved songs. They need internet again after that.`} none={!kept && !sizes?.songs} run={() => clear('songs')}>{kept ? `${plural(kept, 'song')}, ${asked} of them downloaded and ${kept - asked} from the cache${sizes ? `, ${size(sizes.songs)}` : ''}. They start at once and play without internet` : `${keeps() ? 'Songs' : 'Free songs'} you listen to are kept here, and then play without internet`}</Clear>
      <Clear title="Pages and covers" sure="Press again to delete the saved pages and covers. They load again when you open them." run={() => clear('pages')}>{sizes ? `${size(sizes.pages)}, kept so they open faster and without internet` : 'Kept so they open faster and without internet'}</Clear>
    </Group>
  )
}

export function Downloads() {
  const device = useLibrary(s => s.device), kept = useLibrary(s => s.kept), tracks = useMemo(() => [...kept, ...device].filter(t => t.saved), [kept, device]), keeps = useUI(s => s.account.keeps)
  const add = () => useUI.getState().set({ sheet: { name: 'download' } })
  return (
    <div className="screen">
      <div className="topbar"><IconButton glass label="Back" icon="back" size={22} onClick={() => useUI.getState().back()} /><h1>Downloads</h1><IconButton label="Download from a link" icon="link" onClick={add} /></div>
      <Coming />
      {tracks.length > 0
        ? <><p className="note">{plural(tracks.length, 'song')}. These play without a connection.</p><TrackList tracks={tracks} from={{ kind: 'playlist', id: 'raag:downloads', title: 'Downloads', subtitle: plural(tracks.length, 'song'), art: tracks.find(t => t.art)?.art }} /></>
        : <Empty icon="download" title="Nothing downloaded yet" action={<button className="btn primary" onClick={() => useUI.getState().go({ name: 'free' })}>Free music</button>}>Open the menu of a song, or a playlist, and press Download. You can also save an audio file from a link, with the button at the top.</Empty>}
      <div className="invite glass"><div><h3>Songs from YouTube Music</h3><p>{keeps ? 'Your account has Premium, so they download right here. Press Download on a song or a whole playlist. YouTube lets them play without internet for 30 days, and renews that whenever you are online.' : 'With YouTube Premium they download right here in Raag. Sign in with an account that has it.'}</p></div></div>
      {!device.length && <div className="invite glass"><div><h3>Music already on this device</h3><p>It plays offline too.</p></div><AddFolder /></div>}
    </div>
  )
}
