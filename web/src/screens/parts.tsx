import { IconButton } from '../components/bits'
import { call, platform } from '../lib/bridge'
import { useLibrary } from '../store/library'
import { useUI } from '../store/ui'

export function Back({ title }: { title?: string }) {
  return <div className="topbar"><IconButton glass label="Back" icon="back" size={22} onClick={() => useUI.getState().back()} />{title && <h1>{title}</h1>}</div>
}

export function AddFolder({ small }: { small?: boolean }) {
  const busy = useLibrary(s => s.scanning)
  const label = platform === 'android' ? 'Find songs on this phone' : 'Add a music folder'
  const run = () => useLibrary.getState().scanDevice(true).catch(e => useUI.getState().say(e.message))
  return small ? <IconButton glass label={label} icon="folder" size={20} disabled={busy} onClick={run} /> : <button className="btn primary" disabled={busy} onClick={run}>{busy ? 'Reading songs' : label}</button>
}

export const signIn = () => void call('ytm.show', { signIn: true }).catch(e => useUI.getState().say(e.message))
