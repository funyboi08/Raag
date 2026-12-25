// Runs before the first paint, so Raag never opens in the wrong theme for a moment.
(() => {
  let want = 'system'
  try { want = JSON.parse(localStorage.getItem('raag.settings') || '{}').theme || 'system' } catch { /* Follow the device. */ }
  const dark = want === 'system' ? (window.raagDark ?? matchMedia('(prefers-color-scheme: dark)').matches) : want === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
})()
