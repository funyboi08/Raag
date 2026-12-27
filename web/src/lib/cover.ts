import { platform } from './bridge'

/**
 * Raag keeps the covers it draws on this device, so they show at once and without internet.
 * Only a picture on screen gets this address. The song keeps the real one, which also means something on other devices.
 */
export const drawn = (url?: string) => (platform !== 'web' && url?.startsWith('https://') && !url.includes('/device-art/') ? '/cover/' + encodeURIComponent(url) : url)
