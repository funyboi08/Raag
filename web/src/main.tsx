import '@fontsource-variable/anek-latin/wght.css'
import '@fontsource-variable/anek-devanagari/wght.css'
import './styles/app.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { platform } from './lib/bridge'

document.documentElement.dataset.platform = platform
// In a plain browser there is no native shell, so development uses stand-in data. Release builds leave it out.
if (import.meta.env.DEV && platform === 'web') await import('./lib/standIn').then(m => m.install())
createRoot(document.getElementById('root')!).render(<App />)
