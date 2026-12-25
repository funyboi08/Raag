/**
 * Runs in the web players of Spotify, Apple Music and Amazon Music. Browsers show what such a page plays on the lock
 * screen and pass earbud buttons on to it, but Android's web view does neither. This hands both to Raag's own controls.
 */
export {}
type Act = (e: { action: string; seekTime?: number }) => void
const w = window as any
if (w === w.top && w.raagMedia && !w.__raagMedia) {
  const acts: Record<string, Act> = {}
  let about: any = null, said = 'none', el: HTMLMediaElement | null = null, last = ''
  const tell = () => {
    const playing = el ? !el.paused && !el.ended : said === 'playing'
    if (!el && !about) return
    const art = about?.artwork?.length ? about.artwork[about.artwork.length - 1].src : ''
    const m = { playing, title: about?.title ?? '', artist: about?.artist ?? '', album: about?.album ?? '', art, at: el?.currentTime || 0, of: el && isFinite(el.duration) ? el.duration : 0 }
    const key = [playing, m.title, m.artist, art, Math.round(m.of)].join('|')
    if (key !== last) { last = key; w.raagMedia.postMessage(JSON.stringify(m)) }
  }
  w.MediaMetadata ??= class { title = ''; artist = ''; album = ''; artwork = []; constructor(init = {}) { Object.assign(this, init) } }
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: {
    get metadata() { return about }, set metadata(m) { about = m; tell() },
    get playbackState() { return said }, set playbackState(s) { said = s; tell() },
    setActionHandler(name: string, fn: Act | null) { if (fn) acts[name] = fn; else delete acts[name] },
    setPositionState() {}, setMicrophoneActive() {}, setCameraActive() {},
  } })
  const play = HTMLMediaElement.prototype.play, known = new WeakSet<HTMLMediaElement>()
  HTMLMediaElement.prototype.play = function () {
    if (!this.muted) el = this
    if (!known.has(this)) { known.add(this); for (const k of ['playing', 'pause', 'ended', 'durationchange']) this.addEventListener(k, () => { if (el === this) { if (k !== 'durationchange') last = ''; tell() } }) }
    return play.call(this)
  }
  const NAMES: Record<string, string> = { play: 'play', pause: 'pause', next: 'nexttrack', previous: 'previoustrack', seek: 'seekto' }
  w.__raagMedia = (name: string, at: number) => {
    const action = NAMES[name], fn = acts[action]
    if (fn) fn({ action, seekTime: at })
    else if (name === 'play') void el?.play().catch(() => {})
    else if (name === 'pause') el?.pause()
    else if (name === 'seek' && el) el.currentTime = at
  }
}
