import { memo, useDeferredValue, useEffect, useLayoutEffect } from 'react'
import { MiniPlayer, NowPlaying, SideBar, TabBar } from './components/chrome'
import { cx, forgetRemote } from './components/bits'
import { Sheets } from './components/sheets'
import { call, on, platform, ytm } from './lib/bridge'
import { readAhead } from './lib/ahead'
import { lastAccount, lastHome, newAccount, remember } from './lib/lastHome'
import { away, useAway } from './lib/online'
import { keepPace, setPace } from './lib/pace'
import { currentPrahar } from './lib/prahar'
import { Screen } from './screens'
import { restoreDownloads } from './store/downloads'
import { useLibrary } from './store/library'
import { restoreLink } from './store/link'
import { next, previous, restorePlayer, toggle } from './store/player'
import { restoreTaste } from './store/taste'
import { applyTheme, useAbout, useSettings, type About } from './store/settings'
import { useUI, type Route } from './store/ui'

/** YouTube Music cannot say who is signed in without internet. A wrong answer would drop the saved pages, so it is not even asked. */
const unsure = () => useUI.setState(u => ({ account: { ...u.account, ...(!u.account.ready && away() && lastAccount()), failed: true } }))
let ahead = 0
async function refreshAccount() {
  if (away()) return unsure()
  try {
    const s = await ytm<{ signedIn: boolean; name: string; photo: string; premium: boolean; keeps?: boolean; id: string }>('status')
    if (away()) return unsure()
    const a = useUI.getState().account
    useUI.setState({ account: { ready: true, failed: false, ...s } })
    remember(s)
    if (s.signedIn) { clearTimeout(ahead); ahead = window.setTimeout(() => void readAhead(), 20_000) }
    // Another account, or none: also when the sign-in ran out while Raag was closed.
    const other = (!s.signedIn || !!s.id) && newAccount(s.signedIn ? s.id : '')
    if (other || (a.ready && s.signedIn !== a.signedIn)) { lastHome.drop(); useLibrary.getState().leaveAccount(); forgetRemote() }
  } catch { unsure() }
}

const HOME = { name: 'home' } as const
const Page = memo(function Page({ route }: { route: Route }) { return <Screen route={route} /> })

/** The page on screen. It is built at a lower priority, so the tab you pressed answers at once. */
function Pages() {
  const stack = useDeferredValue(useUI(s => s.stack)), { route, top } = stack[stack.length - 1]
  const key = route.name === 'home' ? 'home' : stack.length + route.name + ('id' in route ? route.id : 'raag' in route ? route.raag : '')
  useLayoutEffect(() => { document.getElementById('scroller')!.scrollTop = top }, [key])
  return (
    <main id="scroller">
      {/* Home stays built, so coming back to it is instant and it is where you left it. */}
      <div className="page" hidden={route.name !== 'home'}><Page route={HOME} /></div>
      {route.name !== 'home' && <div key={key} className="page"><Page route={route} /></div>}
    </main>
  )
}

function Toast() {
  const toast = useUI(s => s.toast)
  return <div className="toasts" role="status" aria-live="polite">{toast && <div key={toast.key} className={cx('toast glass blur', toast.title && 'titled')} onClick={() => useUI.setState({ toast: null })}>{toast.title && <strong>{toast.title}</strong>}<span>{toast.text}</span>{toast.free && <button type="button" className="text-btn" onClick={() => { useUI.getState().go({ name: 'free' }); useUI.setState({ toast: null }) }}>See free music without ads</button>}</div>}</div>
}

export function App() {
  const glass = useSettings(s => s.glass)
  useEffect(() => {
    const ready = useLibrary.getState().restore().then(restorePlayer)
    void restoreTaste().catch(() => {})
    void ready.then(restoreDownloads).catch(() => {})
    void ready.catch(() => {}).then(restoreLink)
    // Android keeps its splash screen up until the page has its songs, or for a second if they are slow.
    if (platform === 'android') void Promise.race([ready.catch(() => {}), new Promise(r => setTimeout(r, 1000))]).then(() => requestAnimationFrame(() => requestAnimationFrame(() => void call('drawn'))))
    void refreshAccount()
    applyTheme()
    call<About>('about').then(a => { if (a) useAbout.setState(a) }, () => {})
    const off = [useAway.subscribe(s => { if (!s.away) void refreshAccount() }), on('ytm.ready', refreshAccount), on('window.full', (v: boolean) => document.documentElement.toggleAttribute('data-full', v)), on('open.settings', () => useUI.getState().go({ name: 'settings' }))]
    const keys = (e: KeyboardEvent) => {
      if ((e.target as Element).closest('input, textarea')) return
      if (e.key === 'Escape') useUI.getState().back()
      else if (e.key === ' ' && !(e.target as Element).closest('button, [role=slider]')) { e.preventDefault(); toggle() }
      else if (e.key === 'ArrowRight' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void next() }
      else if (e.key === 'ArrowLeft' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); previous() }
    }
    addEventListener('keydown', keys)
    const light = () => document.documentElement.style.setProperty('--warm', currentPrahar().warm + '%')
    light()
    const hour = setInterval(light, 600_000)
    return () => { off.forEach(fn => fn()); removeEventListener('keydown', keys); clearInterval(hour) }
  }, [])
  useEffect(() => {
    // A phone draws up to 120 pictures a second, and a live blur takes half of the time it has for each.
    if (glass !== 'auto' || platform === 'android') return setPace(glass !== 'full')
    setPace(false)
    if (platform !== 'web') return keepPace(document.getElementById('scroller')!)
  }, [glass])
  return (
    <div className="app">
      <div className="ambient" aria-hidden />
      <SideBar />
      <Pages />
      <div className="top-fade" aria-hidden />
      <div className="dock"><div className="dock-fade" aria-hidden /><MiniPlayer /><TabBar /></div>
      <NowPlaying />
      <Sheets />
      <Toast />
    </div>
  )
}
