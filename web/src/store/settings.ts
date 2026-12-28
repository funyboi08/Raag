import { create } from 'zustand'
import { call, on, platform } from '../lib/bridge'

export type Theme = 'system' | 'light' | 'dark'
export type Quality = 'auto' | 'low' | 'high'
export type Glass = 'auto' | 'full' | 'simple'
export interface Settings {
  theme: Theme
  glass: Glass
  /** Streaming quality on Wi-Fi, which is also the only one a Mac uses. */
  wifi: Quality
  mobile: Quality
  saver: boolean
  wifiDownloads: boolean
  /** With YouTube Premium, songs you listen to stay on this device. Free songs always do. */
  keepPlayed: boolean
  /** A song that is also saved on this device plays from there: no data, no ads, and it may go on in the background. */
  savedCopies: boolean
  /** Look for Raag on your other devices, on the same Wi-Fi and the same account. */
  link: boolean
  /** Have the song you last played on another device ready here. */
  pickUp: boolean
  /** When a queue ends, choose what comes next by what was finished and skipped here. */
  smart: boolean
  /** How much later than others this device is heard, in milliseconds. Bluetooth adds some. */
  late: number
}

/** What the shell can do on this device. */
export interface About { version: string; equaliser: boolean; ytmApp: boolean }

const KEY = 'raag.settings'     // public/theme.js reads this too, before the first paint.
const FIRST: Settings = { theme: 'system', glass: 'auto', wifi: 'auto', mobile: 'auto', saver: false, wifiDownloads: true, keepPlayed: true, savedCopies: false, link: false, pickUp: false, smart: true, late: 0 }
function read(): Settings { try { return { ...FIRST, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return FIRST } }

export const useSettings = create<Settings>(() => read())
export const useAbout = create<About>(() => ({ version: '', equaliser: false, ytmApp: false }))
export const change = (p: Partial<Settings>) => useSettings.setState(p)

const night = matchMedia('(prefers-color-scheme: dark)')
let deviceDark: boolean = (window as any).raagDark ?? night.matches

export function applyTheme() {
  const { theme } = useSettings.getState(), dark = theme === 'system' ? deviceDark : theme === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0D111B' : '#F3F1EC')
  void call('theme', { dark, follow: theme === 'system' }).catch(() => {})
}
const deviceTheme = (dark: boolean) => { deviceDark = dark; applyTheme() }
on('system.dark', deviceTheme)
if (platform !== 'android') night.addEventListener('change', e => { if (useSettings.getState().theme === 'system') deviceTheme(e.matches) })

useSettings.subscribe((s, was) => {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* Storage is off: the choice lasts until Raag closes. */ }
  if (s.theme !== was.theme) {
    if (s.theme === 'system' && platform !== 'android') void call('theme', { dark: deviceDark, follow: true }).catch(() => {}).then(() => { deviceDark = night.matches; applyTheme() })
    else applyTheme()
  }
})

/** True on mobile data. A Mac, or a phone that does not say, counts as Wi-Fi. */
export const onMobileData = () => (navigator as any).connection?.type === 'cellular'
export const quality = (): Quality => { const s = useSettings.getState(); return onMobileData() ? (s.saver ? 'low' : s.mobile) : s.wifi }
export const saving = () => useSettings.getState().saver && onMobileData()
