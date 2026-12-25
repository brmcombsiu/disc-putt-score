import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import './ui/styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { startAccount } from './cloud/account'
import { refreshPush } from './cloud/push'
import { loadLibrary } from './store/library'
import { App } from './ui/App'
import { startOffline } from './ui/offline'

void loadLibrary().then(() => { startAccount(); return refreshPush() }).catch(() => undefined)
const root = document.getElementById('root')
if (root) createRoot(root).render(<StrictMode><App /></StrictMode>)
void startOffline()
// Ask the browser not to evict scores under storage pressure.
void navigator.storage?.persist?.().catch(() => false)
