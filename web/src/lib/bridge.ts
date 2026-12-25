/** The one seam between the interface and the Mac and Android shells. */
export type Platform = 'mac' | 'android' | 'web'
type Listener = (data: any) => void

const w = window as any
export const platform: Platform = w.webkit?.messageHandlers?.raag ? 'mac' : w.raagNative ? 'android' : 'web'

let counter = 0
const waiting = new Map<string, { resolve(v: any): void; reject(e: Error): void; timer: number }>()
const listeners = new Map<string, Set<Listener>>()

export function on(name: string, fn: Listener): () => void {
  const set = listeners.get(name) ?? new Set()
  listeners.set(name, set.add(fn))
  return () => { set.delete(fn) }
}

export function emit(name: string, data: any) {
  listeners.get(name)?.forEach(fn => fn(data))
}

function settle(m: { id: string; ok: boolean; result?: any; error?: string }) {
  const p = waiting.get(m.id)
  if (!p) return
  waiting.delete(m.id)
  clearTimeout(p.timer)
  if (m.ok) p.resolve(m.result)
  else p.reject(new Error(m.error || 'Something went wrong'))
}

/** Shells deliver every message here: replies, engine traffic and events. */
function receive(raw: string) {
  const m = JSON.parse(raw)
  if (m.type === 'reply') settle(m)
  else if (m.type === 'engine') m.data.type === 'reply' ? settle(m.data) : emit('ytm.' + m.data.type, m.data)
  else if (m.type === 'event') emit(m.name, m.data)
}
w.__raagEmit = receive
if (platform === 'android') w.raagNative.onmessage = (e: MessageEvent) => receive(e.data)

let sendWeb: ((id: string, method: string, params: any) => void) | undefined
export function useWebStandIn(send: typeof sendWeb) { sendWeb = send }

function send(id: string, method: string, params: object) {
  if (platform === 'mac') w.webkit.messageHandlers.raag.postMessage({ id, method, params })
  else if (platform === 'android') w.raagNative.postMessage(JSON.stringify({ id, method, params }))
  else sendWeb?.(id, method, params)
}

export function call<T = any>(method: string, params: object = {}, seconds = 30): Promise<T> {
  const id = 'c' + ++counter
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      waiting.delete(id)
      reject(new Error('No answer. Check your connection and try again.'))
    }, seconds * 1000)
    waiting.set(id, { resolve, reject, timer })
    send(id, method, params)
  })
}

/** Sends a request to the engine inside YouTube Music's page. */
export const ytm = <T = any>(method: string, params: object = {}) => call<T>('ytm', { method, params })
