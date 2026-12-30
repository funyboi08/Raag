/**
 * Runs inside music.youtube.com, in the web view where you are signed in.
 * It asks YouTube Music's own page to fetch and play, so your account, Premium status, ads,
 * play history and artist payouts work exactly as they do on the website.
 */
import * as parse from '../ytm/parse'
import { answerFor, held, offered } from '../ytm/held'
import type { Card, Part } from '../lib/types'

declare global {
  interface Window {
    __raag?: { dispatch(id: string, method: string, params: string): void; settle(late?: boolean): void }
    ytcfg?: { get(key: string): any }
    webkit?: any
    raagEngine?: { postMessage(s: string): void }
  }
}

const post = (msg: object) => {
  const s = JSON.stringify(msg)
  if (window.webkit?.messageHandlers?.raagEngine) window.webkit.messageHandlers.raagEngine.postMessage(s)
  else window.raagEngine?.postMessage(s)
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

async function until<T>(find: () => T | undefined | null | false, seconds: number, what: string): Promise<T> {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const v = find()
    if (v) return v
    if (Date.now() > end) throw new Error(what)
    await wait(120)
  }
}

const app = () => document.querySelector('ytmusic-app') as any
const player = () => document.querySelector('#movie_player') as any
const net = () => until(() => app()?.networkManager?.fetch && app().networkManager, 20, 'YouTube Music did not finish loading')
const deck = () => until(() => player()?.loadVideoById && player(), 20, 'The YouTube Music player did not load')

async function ask(path: string, body: object): Promise<any> {
  const n = await net()
  const r = await n.fetch(path, body)
  if (!r) throw new Error('YouTube Music sent no answer')
  return r
}

const FILTERS: Record<string, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
  albums: 'EgWKAQIYAWoKEAkQBRAKEAMQBA==',
  artists: 'EgWKAQIgAWoKEAkQBRAKEAMQBA==',
  playlists: 'EgWKAQIoAWoKEAkQBRAKEAMQBA==',
}

/** The parts of this account's library on YouTube Music. */
const LIBRARY: Record<string, string> = {
  playlists: 'FEmusic_liked_playlists',
  songs: 'FEmusic_liked_videos',
  albums: 'FEmusic_liked_albums',
  artists: 'FEmusic_library_corpus_artists',
  uploads: 'FEmusic_library_privately_owned_tracks',
  history: 'FEmusic_history',
}

let wanted = ''
/** Does YouTube offer this account its best audio? Only Premium gets it, and only a song's own answer says so. */
let best = false
/** High quality was asked for before that was known: look once this song plays. */
let lift = false
/** Where this song was asked to start. The player still says 0 in its first moment, and the better stream must not start there. */
let from = 0
/** Has this account paid for YouTube Premium? YouTube's own page says so, and nothing else is trusted. */
const premium = () => !!window.ytcfg?.get('LOGGED_IN') && !!window.ytcfg?.get('IS_SUBSCRIBER')
/**
 * Premium includes playing in the background, on phones' web pages too. YouTube Music's page does not pass that on to its
 * player, so Raag does, with the player's own setting. Without Premium it is left alone, and YouTube's limit applies.
 */
const extras = (): Record<string, string> => premium() && /Android/.test(navigator.userAgent) ? { backgroundable: '1' } : {}
/** The song put in the player ahead of time, and where in it. Pressing play then skips a step. */
let cued = { id: '', at: 0 }
/** The next song. The player fetches its start once this one is well under way. */
let after = ''
/** Someone wants to hear something. A song asked for while the page is off the screen waits, and starts when it is back. */
let going = false
let volume = 100
let ticking = 0, beat = 500      // Milliseconds between reports of the time.
let last = ''
let op = 0
/** Playing together with another device: where the song was, and when, by this device's clock. */
let pace: { id: string; at: number; when: number } | null = null
/** What a jump costs on this device. Learnt from how late the last one came out. */
let slack = 0.25
let jumped = 0
/** When this song started or jumped. Just after that one more small jump goes unnoticed, and is quicker than speeding up. */
let fresh = 0

/**
 * Keeps this player level with the other device. A large gap takes a jump. A small one is closed by playing a few per cent
 * faster or slower for a moment, which nobody hears.
 */
function keepPace(p: any, id: string) {
  const video = document.querySelector('video')
  if (!video) return
  const gap = pace?.id === id ? pace.at + (Date.now() - pace.when) / 1000 - p.getCurrentTime() : 0
  // How far off the last jump came out is what the next one has to allow for.
  if (pace?.id === id && jumped > 0 && Date.now() - jumped > 1000) { if (Date.now() - jumped < 4000 && Math.abs(gap) < 1.5) slack = Math.min(1.5, Math.max(0, slack + gap)); jumped = -jumped }
  if (!pace || pace.id !== id || Math.abs(gap) < 0.03) { if (video.playbackRate !== 1) video.playbackRate = 1; return }
  fresh ||= Date.now()
  if (Math.abs(gap) > (Date.now() - fresh < 9000 ? 0.15 : 0.6)) {
    if (Date.now() - Math.abs(jumped) < 1900) return
    video.playbackRate = 1
    jumped = Date.now()
    const to = p.getCurrentTime() + gap + slack
    if (to < (p.getDuration() || 0) - 1) p.seekTo(to, true)
    return
  }
  video.playbackRate = 1 + Math.max(-0.08, Math.min(0.08, gap * 0.8))
}

function report() {
  const p = player()
  if (!p?.getPlayerState) return
  const state = p.getPlayerState()
  const ad = p.classList.contains('ad-showing')
  const name = state === 1 ? 'playing' : state === 2 ? 'paused' : state === 3 ? 'loading' : state === 0 ? 'ended' : 'idle'
  const id = p.getVideoData?.()?.video_id ?? ''
  const key = `${name}|${ad}|${id}`
  showAd(ad)
  if (key !== last) {
    last = key
    if (name === 'playing') fresh = 0
    // Exactly where it stopped. While Raag is hidden, the last report of the time can be seconds old.
    if (name === 'paused' && !ad && p.getCurrentTime() > 0) post({ type: 'time', at: p.getCurrentTime(), of: p.getDuration() || 0, videoId: id, now: Date.now() })
    post({ type: 'state', state: name, ad, videoId: id })
  }
  if (name === 'playing' && !ad && lift) {
    lift = false
    best = !!p.getPlayerResponse?.()?.streamingData?.adaptiveFormats?.some((f: any) => f.audioQuality === 'AUDIO_QUALITY_HIGH')
    if (best) return p.loadVideoByPlayerVars({ video_id: id, start: Math.max(p.getCurrentTime() || 0, from), ...extras(), aac_high: '1' })
  }
  if (name === 'playing' && !ad && after && p.getCurrentTime() > 4) { p.queueNextVideo?.({ videoId: after, video_id: after, ...extras() }); after = '' }
  if (name === 'playing' && !ad) { post({ type: 'time', at: p.getCurrentTime() || 0, of: p.getDuration() || 0, videoId: id, now: Date.now() }); keepPace(p, id) }
}

/**
 * The page hides its player when a song is started this way. During an ad, bring the player forward,
 * so YouTube's own ad and its Skip button can be seen and used.
 */
const AD_VIEW = `
html.raag-ad ytmusic-player-page { visibility: visible !important; transition: none !important; transform: none !important; inset: 0 !important; width: 100% !important; height: 100% !important; z-index: 9999 !important; background: #030303 }
html.raag-ad ytmusic-player-page #main-panel { transition: none !important }
html.raag-ad ytmusic-player-page #side-panel { display: none !important }
html.raag-ad ytmusic-player#player { opacity: 1 !important; transform: none !important; transition: none !important }
html.raag-ad ytmusic-player #song-video { display: block !important }
html.raag-ad ytmusic-player #song-image { display: none !important }`
let style: HTMLStyleElement | undefined
function showAd(on: boolean) {
  const root = document.documentElement
  if (on === root.classList.contains('raag-ad')) return
  if (!style?.isConnected) {
    style = document.createElement('style')
    style.textContent = AD_VIEW
    document.head.append(style)
  }
  root.classList.toggle('raag-ad', on)
  dispatchEvent(new Event('resize'))   // The player sizes itself to its box.
}

/** Off the screen, YouTube Music may not start a song at all. The shell asks a moment later, and then it counts as paused. `late`: a song that still loads by then will not come either. */
function settle(late = false) {
  if (premium()) return
  const state = player()?.getPlayerState?.()
  if (!document.hidden || state === 1 || (state === 3 && !late)) return
  going = false
  post({ type: 'state', state: 'paused', ad: false, videoId: wanted })
}

/*
 * YouTube Music's own Download, for accounts with Premium. Its page fetches the song, keeps it protected and checks that it may
 * still be played. It has that button on its website for computers only, and the page says which of the two this is.
 */
const entities = () => app()?.getState?.()?.entities
const downloads = () => premium() && !window.ytcfg?.get('IS_MOBILE_WEB')
/** The page has its list of downloads a moment after everything else. */
const listed = () => until(() => app()?.inst?.store?.subscribe && app().inst.store, 20, '')
const press = (actionName: string, to: any) => { app().dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true, detail: { actionName, args: [to], optionalAction: true, returnValue: [] } })) }
const stateOf = (id: string) => held(entities(), Date.now()).find(h => h.track.videoId === id)?.state
/** Just after opening, the page is still reading its own list. Without internet there is nothing else to play, so Raag waits for it. */
async function answer(id: string) {
  for (let i = 0; i < 50 && !navigator.onLine && downloads() && !Object.keys(entities()?.playbackData ?? {}).length; i++) await new Promise(r => setTimeout(r, 150))
  return answerFor(entities(), id, Date.now())
}
const born = Date.now()
let told = '', telling = 0
/** Tells Raag which songs are here. The page needs a moment to read its own list, so an empty one is not believed at first. */
function tellHeld() {
  telling = 0
  const songs = held(entities(), Date.now()), sure = songs.length > 0 || Date.now() - born > 15_000
  const now = sure + songs.map(h => h.track.videoId + h.state).join()
  if (now === told) return
  told = now
  post({ type: 'held', sure, songs })
}
function watchHeld() {
  void listed().then(store => {
    let last = entities()
    store.subscribe(() => { const e = entities(); if (e === last) return; last = e; telling ||= window.setTimeout(tellHeld, 400) })
    tellHeld()
    setTimeout(tellHeld, 16_000)
  }, () => {})
}

let hooked: any
async function hook() {
  const p = await deck()
  if (hooked !== p) {
    hooked = p
    p.addEventListener('onStateChange', report)
    p.addEventListener('onError', (code: number) => { cued.id = ''; post({ type: 'error', code, videoId: wanted }) })
  }
  if (!ticking) {
    ticking = window.setInterval(report, beat)
    document.addEventListener('visibilitychange', () => { const now = player(); if (!document.hidden && going && now?.getPlayerState?.() === -1) now.playVideo() })
  }
  return p
}

const methods: Record<string, (p: any) => any> = {
  beat({ ms }) { beat = ms; if (!ticking) return; clearInterval(ticking); ticking = window.setInterval(report, beat); report() },
  async status() {
    await net()
    const cfg = window.ytcfg
    const signedIn = !!cfg?.get('LOGGED_IN')
    let name = '', photo = ''
    if (signedIn) {
      try {
        const m = await ask('/account/account_menu', {})
        const h = m.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer?.header?.activeAccountHeaderRenderer
        name = h?.accountName?.runs?.[0]?.text ?? ''
        photo = h?.accountPhoto?.thumbnails?.at(-1)?.url ?? ''
      } catch { /* The name is a nicety. */ }
    }
    // The same for this account on every device, so Raag on your phone and on your Mac can recognise each other.
    return { signedIn, name, photo, premium: premium(), keeps: premium(), id: signedIn ? String(cfg?.get('DATASYNC_ID') ?? '') : '' }
  },
  home: async ({ next }) => parse.home(await ask('/browse', next ? { continuation: next } : { browseId: 'FEmusic_home' })),
  search: async ({ query, filter }) => parse.search(await ask('/search', { query, ...(FILTERS[filter] ? { params: FILTERS[filter] } : {}) })),
  suggest: async ({ query }) => parse.suggestions(await ask('/music/get_search_suggestions', { input: query })),
  moods: async () => parse.moods(await ask('/browse', { browseId: 'FEmusic_moods_and_genres' })),
  mood: async ({ id, params }) => parse.home(await ask('/browse', { browseId: id, params })).shelves,
  /** The first covers on a category's page. The whole page can be 3 MB, so this reads its beginning and hangs up. */
  async moodCovers({ id, params }) {
    await net()
    const line = new AbortController(), late = setTimeout(() => line.abort(), 12_000)
    try {
      const r = await fetch('/youtubei/v1/browse?prettyPrint=false', {
        method: 'POST', credentials: 'omit', signal: line.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ context: { client: window.ytcfg?.get('INNERTUBE_CONTEXT')?.client }, browseId: id, params }),
      })
      if (!r.ok || !r.body) throw new Error('YouTube Music sent no answer')
      const page = r.body.getReader(), words = new TextDecoder()
      let start = '', found: string[] = []
      while (found.length < 4 && start.length < 400_000) {
        const { done, value } = await page.read()
        if (value) found = parse.covers(start += words.decode(value, { stream: true }))
        if (done) break
      }
      return found.slice(0, 4)
    } finally { clearTimeout(late); line.abort() }
  },
  collection: async ({ id, params }) => parse.collection(await ask('/browse', { browseId: id, ...(params ? { params } : {}) }), id),
  more: async ({ next }) => parse.moreTracks(await ask('/browse', { continuation: next })),
  /** The next part of any list, from a page or from a search. */
  part: async ({ next, search }) => parse.part(await ask(search ? '/search' : '/browse', { continuation: next })),
  /** All of this account's playlists. */
  async library() {
    const first = parse.part(await ask('/browse', { browseId: LIBRARY.playlists })), all: Card[] = [...first.items]
    for (let next = first.next, i = 0; next && i < 40; i++) { const p: Part | undefined = await ask('/browse', { continuation: next }).then(parse.part, () => undefined); all.push(...(p?.items ?? [])); next = p?.items.length ? p.next : undefined }
    return all.filter(c => c.kind === 'playlist')
  },
  /** The first part of what this account saved, uploaded or listened to. */
  mine: async ({ what }) => parse.part(await ask('/browse', { browseId: LIBRARY[what] })),
  /** Presses Download on a song, and answers once it is here. */
  async keep({ videoId }) {
    await net()
    if (!downloads()) throw new Error('premium')
    await listed()
    if (stateOf(videoId) === 'here') return true
    const to = offered(await ask('/next', { videoId, isAudioOnly: true }), videoId)
    if (!to) throw new Error('none')
    press('yt-offline-video-endpoint', { ...to, offlineVideoEndpoint: { ...to.offlineVideoEndpoint, action: 'ACTION_ADD' } })
    // It starts within a few seconds or not at all. A slow connection may then take its time.
    for (const start = Date.now(); Date.now() - start < 160_000; await wait(300)) {
      const state = stateOf(videoId)
      if (state === 'here') return true
      if (state !== 'coming' && Date.now() - start > 15_000) break
    }
    throw new Error('failed')
  },
  /** Takes downloaded songs away again. */
  async unkeep({ videoIds }) {
    await net()
    for (const videoId of videoIds) if (stateOf(videoId)) { press('yt-signal-action-delete-download', { signalAction: { signal: 'DELETE_DOWNLOAD', targetId: videoId } }); await wait(40) }
  },
  /** How much room YouTube's page uses on this device, in bytes. */
  room: async () => (await navigator.storage?.estimate?.())?.usage ?? 0,
  /** Adds songs to a playlist of this account, the way YouTube Music's own Save to playlist does. */
  async add({ playlist, videoIds }) {
    const n = await ask('/browse/edit_playlist', parse.addition(playlist, videoIds)).then(r => parse.additions(r, videoIds.length), () => undefined)
    if (n === undefined) throw new Error('YouTube Music did not add this. It only allows it for playlists you made yourself.')
    return n
  },
  /** Takes a song out of a playlist of this account, the way Remove from playlist does in YouTube Music's own menu. */
  async takeOut({ playlist, videoId, spot }) {
    if (!(await ask('/browse/edit_playlist', parse.removal(playlist, videoId, spot)).then(parse.removed, () => false))) throw new Error('YouTube Music did not remove this song. Try again in a moment.')
  },
  /** A new playlist in this account, which only they can see. */
  async make({ name }) {
    const r = await ask('/playlist/create', { title: parse.titleFor(name), privacyStatus: 'PRIVATE' }).catch(() => undefined)
    if (!r?.playlistId) throw new Error('YouTube Music did not make the playlist. Sign in there and try again.')
    return r.playlistId
  },
  async radio({ videoId }) {
    return parse.watch(await ask('/next', { videoId, playlistId: 'RDAMVM' + videoId, isAudioOnly: true })).queue
  },
  async lyrics({ videoId }) {
    const { lyricsId } = parse.watch(await ask('/next', { videoId, isAudioOnly: true }))
    return lyricsId ? parse.lyrics(await ask('/browse', { browseId: lyricsId })) : null
  },
  /** `quality` uses the player's own options. Its "high" gives an account without Premium a lesser stream than usual, so it is only asked for when the best one is there. */
  async load({ videoId, at = 0, play = true, quality = 'auto' }) {
    const my = ++op
    const p = await hook(), here = await answer(videoId)
    if (my !== op) return
    wanted = videoId
    from = at
    going = play
    last = ''
    p.unMute?.()
    p.setVolume(volume)
    // A song that YouTube has downloaded here (`here`) plays from this device, with internet or without.
    const wish = here ? null : quality === 'low' ? { prefer_low_quality_audio: '1' } : quality === 'high' && best ? { aac_high: '1' } : null
    const vars = { ...extras(), ...wish, ...(here ? { raw_player_response: here } : {}) }, own = Object.keys(vars).length > 0 && !!p.loadVideoByPlayerVars
    lift = play && quality === 'high' && !best && !here
    const there = play && cued.id === videoId && Math.abs(cued.at - at) < 1 && p.getVideoData?.()?.video_id === videoId
    cued.id = ''
    if (there && !wish) p.playVideo()
    else if (play && own) p.loadVideoByPlayerVars({ video_id: videoId, start: at, ...vars })
    else if (play) p.loadVideoById(videoId, at)
    else { if (own && p.cueVideoByPlayerVars) p.cueVideoByPlayerVars({ video_id: videoId, start: at, ...vars }); else p.cueVideoById(videoId, at); cued = { id: videoId, at } }
  },
  /** Stay level with another device, or stop doing so. */
  follow: async ({ videoId, at, when }) => {
    if (!videoId || pace?.id !== videoId || Math.abs(pace!.at + (when - pace!.when) / 1000 - at) > 0.5) fresh = 0
    pace = videoId ? { id: videoId, at, when } : null
    const p = player(); 
    if (p?.getPlayerState?.() === 1) keepPace(p, p.getVideoData?.()?.video_id ?? '')
  },
  prepare: async ({ videoId }) => { after = stateOf(videoId) === 'here' ? '' : videoId },
  /** What is streaming right now, from the player's own report. */
  async streaming() {
    const p = player(), itag = /\((\d+)\)\s*$/.exec(p?.getStatsForNerds?.()?.codecs ?? '')?.[1]
    const f = itag && p.getPlayerResponse?.()?.streamingData?.adaptiveFormats?.find((x: any) => String(x.itag) === itag)
    return f ? { codec: /opus/.test(f.mimeType) ? 'Opus' : 'AAC', kbps: Math.round((f.averageBitrate ?? f.bitrate) / 1000) } : null
  },
  play: async () => { const my = ++op; going = true; const p = await hook(); if (my === op) p.playVideo() },
  pause: async () => { const my = ++op; going = false; const p = await hook(); if (my === op) p.pauseVideo() },
  seek: async ({ at }) => { from = at; (await hook()).seekTo(at, true) },
  async volume({ value }) {
    volume = Math.round(value * 100)
    player()?.setVolume?.(volume)
  },
}

if (!window.__raag && location.hostname === 'music.youtube.com') {
  window.__raag = {
    settle,
    async dispatch(id, method, params) {
      try {
        const fn = methods[method]
        if (!fn) throw new Error('Unknown request: ' + method)
        post({ type: 'reply', id, ok: true, result: (await fn(JSON.parse(params))) ?? null })
      } catch (e: any) {
        post({ type: 'reply', id, ok: false, error: String(e?.message ?? e) })
      }
    },
  }
  net().then(watchHeld, () => {})
  net().then(() => post({ type: 'ready', signedIn: !!window.ytcfg?.get('LOGGED_IN'), premium: premium(), away: !navigator.onLine }), () => post({ type: 'failed' }))
}
