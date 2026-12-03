import React from 'react'
import ReactDOM from 'react-dom/client'
import Shell from './Shell'
import './index.css'

// keep window errors around for the diagnostics report
window.addEventListener('error', e => window.hub.diagnostics.reportError('screen', `${e.message}\n${e.error?.stack || ''}`))
window.addEventListener('unhandledrejection', e => window.hub.diagnostics.reportError('screen (promise)', String(e.reason?.stack || e.reason)))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Shell />
  </React.StrictMode>,
)
