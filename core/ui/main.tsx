// first: in a browser on a headless host there's no preload, and this makes window.hub
// (does nothing in the desktop app)
import './remote/install'
import React from 'react'
import ReactDOM from 'react-dom/client'
import Shell from './Shell'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/jetbrains-mono/600.css'
import './index.css'

// keep window errors around for the diagnostics report
window.addEventListener('error', e => window.hub.diagnostics.reportError('screen', `${e.message}\n${e.error?.stack || ''}`))
window.addEventListener('unhandledrejection', e => window.hub.diagnostics.reportError('screen (promise)', String(e.reason?.stack || e.reason)))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Shell />
  </React.StrictMode>,
)
