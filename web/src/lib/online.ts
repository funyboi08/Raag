import { create } from 'zustand'

/** Whether this device has no internet right now. */
export const useAway = create<{ away: boolean }>(() => ({ away: globalThis.navigator?.onLine === false }))
export const away = () => useAway.getState().away
for (const name of ['online', 'offline']) globalThis.addEventListener?.(name, () => useAway.setState({ away: navigator.onLine === false }))
