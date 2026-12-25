import { useEffect, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { call, platform } from '../lib/bridge'
import { clockText } from '../lib/text'
import { answer, askForOutputs, cancelConnect, connect, continueHere, forget, leave, lookAtOutputs, playOn, playTogether, setLevel, useLink, useOutputs, type Device, type Output } from '../store/link'
import { change, useSettings } from '../store/settings'
import { useUI } from '../store/ui'
import { Art, IconButton } from './bits'
import { Icon } from './Icon'
import { Slider } from './Slider'

const phone = platform === 'android', here = phone ? 'phone' : 'Mac'
const say = (e: Error) => useUI.getState().say(e.message)

export const outputIcon = (kind?: Output['kind']) => (kind === 'bluetooth' || kind === 'wired' ? 'headphones' : kind === 'screen' ? 'screen' : kind && kind !== 'builtin' ? 'speaker' : phone ? 'phone' : 'laptop')
const KIND: Record<Output['kind'], string> = { builtin: 'Built in', bluetooth: 'Bluetooth', wired: 'Plugged in', usb: 'USB', screen: 'Screen', airplay: 'AirPlay', other: 'Connected' }

function Toggle({ label, on, set, disabled }: { label: string; on: boolean; set(on: boolean): void; disabled?: boolean }) {
  return <input type="checkbox" role="switch" aria-label={label} checked={on} disabled={disabled} onChange={e => set(e.target.checked)} />
}
function Option({ title, children, on, set }: { title: string; children: ReactNode; on: boolean; set(on: boolean): void }) {
  return <label className="switch"><span><b>{title}</b><small>{children}</small></span><input type="checkbox" role="switch" checked={on} onChange={e => set(e.target.checked)} /></label>
}

export function Devices() {
  useEffect(() => { void lookAtOutputs() }, [])
  return <div className="devices sheet-scroll"><Speakers /><Mine /></div>
}

function Speakers() {
  const { list, many, ask, panel } = useOutputs(), on = list.filter(o => o.on).length
  return (
    <section>
      <h3>This {here} plays on</h3>
      {list.map(o => (
        <div key={o.id} className="output" data-on={o.on || undefined}>
          <label className="switch"><span className="output-name"><Icon name={outputIcon(o.kind)} size={22} /><span><b>{o.name}</b><small>{KIND[o.kind]}{o.nick && `, “${o.nick}”`}{o.on && ', playing here'}</small></span></span><Toggle label={o.name} on={o.on} set={yes => playOn(o, yes)} /></label>
          {on > 1 && o.on && o.level !== null && <div className="output-level"><Icon name="volume" size={17} /><Slider label={`Volume of ${o.name}`} read={() => useOutputs.getState().list.find(x => x.id === o.id)?.level ?? 0} subscribe={useOutputs.subscribe} onChange={v => setLevel(o.id, v)} /></div>}
        </div>
      ))}
      {!list.length && <p className="note">Nothing to play on was found.</p>}
      {list.length === 1 && !ask && <p className="note">Connect headphones or a speaker to this {here} and they appear here.</p>}
      {!phone && on > 1 && <p className="note">Every sound on this Mac now plays on all of them. The volume keys have no effect meanwhile, so use the sliders here. Quitting Raag goes back to one.</p>}
      {phone && !ask && !many && list.length > 1 && <p className="note">Android plays to one of these at a time, so turning one on moves the music there.{panel && ' If your phone can play to two pairs of earbuds at once, that choice is in its own sound panel.'}</p>}
      {ask && <button type="button" className="menu-item" onClick={() => void askForOutputs()}><Icon name="headphones" size={21} />Show all my Bluetooth devices</button>}
      {phone && <button type="button" className="menu-item" onClick={() => void call('outputs.panel').catch(say)}><Icon name="speaker" size={21} />Open the phone’s sound panel</button>}
    </section>
  )
}

function Mine() {
  const looking = useSettings(s => s.link), pickUp = useSettings(s => s.pickUp), signedIn = useUI(s => s.account.signedIn)
  const { list, blocked, running } = useLink(useShallow(s => ({ list: s.list, blocked: s.blocked, running: s.running })))
  const mine = list.filter(d => d.known || (d.same && (d.near || d.asking))), strange = list.filter(d => d.near && !d.same && !d.known)
  return (
    <section>
      <h3>Your other devices</h3>
      <Option title="Find my devices" on={looking} set={link => change({ link })}>Looks for Raag on the same Wi-Fi, signed in to the same YouTube Music account. It uses no server.</Option>
      {looking && !signedIn && <p className="note">Sign in to YouTube Music in Raag, with the same account on both devices. <button className="text-btn" onClick={() => useUI.getState().go({ name: 'settings' })}>Open settings</button></p>}
      {looking && signedIn && <>
        {blocked && <p className="note">macOS is not letting Raag look at your network. Allow it in System Settings, Privacy &amp; Security, Local Network.</p>}
        {mine.map(d => <Other key={d.id} d={d} />)}
        {running && !blocked && !mine.length && <p className="note">Looking. Open Raag on your {phone ? 'Mac' : 'phone'}, on the same Wi-Fi, and turn on Find my devices there too.</p>}
        {strange.map(d => <p key={d.id} className="note">{d.name} is nearby, but signed in to another account.</p>)}
        <Option title="Pick up where I stopped" on={pickUp} set={v => change({ pickUp: v })}>Has the last song from your other device ready here, at the same second. It waits for you to press play.</Option>
      </>}
    </section>
  )
}

function Other({ d }: { d: Device }) {
  const together = useLink(s => s.together.includes(d.id)), last = useLink(s => s.last[d.id]), held = useLink(s => s.held), late = useSettings(s => s.late)
  const song = last?.queue[last.index]
  return (
    <div className="other">
      <div className="switch">
        <span className="output-name"><Icon name={d.kind === 'mac' ? 'laptop' : 'phone'} size={22} /><span><b>{d.name}</b><small>{d.on ? 'Connected' : d.asking ? 'Waiting for an answer' : !d.known ? 'Same account, nearby' : d.near ? 'Connecting' : 'Not nearby. Open Raag on it, on the same Wi-Fi.'}</small></span></span>
        {!d.known && !d.asking && <button className="btn primary small" onClick={() => connect(d.id)}>Connect</button>}
        {d.known && !d.asking && <IconButton label={`Remove ${d.name}`} icon="close" size={18} onClick={() => forget(d.id)} />}
      </div>
      {d.asking && <div className="pairing" role="alert">
        <strong>{d.code}</strong>
        <p>{d.asking === 'you' ? `Allow this only if ${d.name} shows the same number.` : `Press Allow on ${d.name} if it shows the same number.`}</p>
        {d.asking === 'you'
          ? <div className="sheet-actions"><button className="btn" onClick={() => answer(d.id, false)}>Don’t allow</button><button className="btn primary" onClick={() => answer(d.id, true)}>Allow</button></div>
          : <button className="btn small" onClick={() => cancelConnect(d.id)}>Cancel</button>}
      </div>}
      {d.on && <Option title="Play together" on={together} set={yes => (yes ? playTogether(d.id) : leave(d.id))}>The same song at the same moment on both. Play, pause or skip on either one.</Option>}
      {d.on && together && held && <p className="note">{held}</p>}
      {d.on && together && <div className="switch"><span><b>Timing</b><small>{late ? `This ${here} plays ${Math.abs(late)} ms ${late > 0 ? 'earlier' : 'later'}` : `If this ${here} sounds late, press plus`}</small></span>
        <span className="stepper"><button type="button" aria-label="Later" onClick={() => change({ late: Math.max(-600, late - 25) })}><i /></button><button type="button" aria-label="Earlier" onClick={() => change({ late: Math.min(600, late + 25) })}><Icon name="plus" size={18} /></button></span></div>}
      {song && !together && <div className="row last">
        <Art url={song.art} seed={song.title} px={44} />
        <span className="row-text"><span className="row-title">{song.title}</span><span className="row-sub">{last.playing && d.on ? `Playing on ${d.name}` : `Last on ${d.name}, at ${clockText(last.at)}`}</span></span>
        <button className="btn small" onClick={() => continueHere(d.id)}>{last.playing && d.on ? 'Move here' : 'Play here'}</button>
      </div>}
    </div>
  )
}
