import { lazy, Suspense, type ComponentType } from 'react'

const waiting: (() => Promise<unknown>)[] = []
/** A screen that nobody needs right at the start. It loads by itself once Raag is up, so it is there before someone opens it. */
export function later<P extends object>(load: () => Promise<ComponentType<P>>) {
  waiting.push(load)
  const Part = lazy(() => load().then(c => ({ default: c }))) as ComponentType<P>
  return (p: P) => <Suspense fallback={null}><Part {...p} /></Suspense>
}
setTimeout(() => waiting.forEach(load => void load().catch(() => {})), 3000)
