import { call, on, platform } from '../lib/bridge'
import { isLive } from '../lib/free'
import { normalise, savedCopy } from '../lib/match'
import { away } from '../lib/online'
import type { Track } from '../lib/types'
import { useLibrary } from './library'
import { saving } from './settings'
import { useUI } from './ui'

/* Which songs play without internet: files on this device, free songs that Raag has saved, songs that YouTube Music has downloaded here for a Premium account, and songs that are also here as a file. */

/** The name a kept song goes by. */
export const nameOf = (t: Track) => t.free ?? t.videoId

let ids: { of: Track[]; set: Set<string> } | undefined
export const isKept = (t: Track, kept = useLibrary.getState().kept) => {
  const name = nameOf(t)
  if (!name) return false
  if (ids?.of !== kept) ids = { of: kept, set: new Set(kept.map(k => nameOf(k)!)) }
  return ids.set.has(name)
}

/** A list asks this for every row, so only files that share a word of the title are compared. */
let files: { of: Track[]; words: Map<string, number[]>; known: Map<string, Track | undefined> } | undefined
const wordsOf = (t: Track) => new Set(normalise(t.title).split(' ').filter(Boolean))
export function copyOf(t: Track): Track | undefined {
  const { device } = useLibrary.getState()
  if (!device.length || !t.artist) return
  if (files?.of !== device) {
    files = { of: device, words: new Map(), known: new Map() }
    device.forEach((d, i) => { for (const w of wordsOf(d)) { const list = files!.words.get(w); if (list) list.push(i); else files!.words.set(w, [i]) } })
  }
  const key = `${t.id} ${t.duration ?? ''}`
  if (!files.known.has(key)) {
    const near = new Set([...wordsOf(t)].flatMap(w => files!.words.get(w) ?? []))
    files.known.set(key, savedCopy(t, [...near].sort((a, b) => a - b).map(i => device[i])))
  }
  return files.known.get(key)
}

export const playsOffline = (t: Track) => !!t.localId || isKept(t) || (!isLive(t) && !!copyOf(t))

/** Everything that plays without internet: kept songs, then your own files. */
export const saved = (s = useLibrary.getState()) => [...s.kept, ...s.device]

/** True when this song can play now. Otherwise it says what is missing. */
export function canPlay(t: Track): boolean {
  if (!away() || playsOffline(t)) return true
  useUI.getState().say(`“${t.title}” needs internet`)
  return false
}

export const tooFull = (what: string) => `Less than 1 GB is free on this ${platform === 'android' ? 'phone' : 'Mac'}, so Raag has stopped ${what} songs`
const FULL = 'raag.full'
const coming = new Map<string, Track>()
const add = (t: Track) => { if (!isKept(t)) useLibrary.setState(s => ({ kept: [t, ...s.kept] })) }

/** Saves the free song that is playing. The shell has most of it already, and says when all of it is here. */
export function keepSong(t: Track) {
  if (!t.free || isLive(t) || isKept(t)) return
  coming.set(t.free, t)
  call<boolean>('song.keep', { id: t.free, extra: !saving() }).then(here => { if (here) add(t) }, (e: Error) => {
    if (e.message !== 'full' || localStorage.getItem(FULL)) return
    localStorage.setItem(FULL, '1')
    useUI.getState().say(tooFull('saving'))
  })
}
on('song.kept', ({ id }: { id: string }) => {
  const t = coming.get(id)
  coming.delete(id)
  if (t) add(t)
  localStorage.removeItem(FULL)
})
on('song.lost', ({ id }: { id: string }) => useLibrary.setState(s => ({ kept: s.kept.filter(t => t.free !== id) })))
