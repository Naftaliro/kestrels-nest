import { useState, useEffect } from 'react'
import { Minus, Square, X, Gamepad2, Eye } from 'lucide-react'
import { BRAND } from '../../../shared/brand'
import NotificationBell from '../notify/NotificationBell'
import { usePad } from '../pad/padStore'

export default function TitleBar() {
  const [version, setVersion] = useState('')
  const remote = window.hub.platform.remote
  // Steam's Game Mode: the window fills the screen and can't be moved or made smaller
  const fullScreen = usePad(s => s.gameMode.gameMode)
  useEffect(() => {
    window.hub.updater.getVersion().then(({ version: v }) => {
      setVersion(v)
    }).catch(() => {
      setVersion('')
    })
  }, [])

  return (
    <div data-pad-region className="flex items-center justify-between h-10 bg-pz-darker border-b border-pz-border drag-region px-4 flex-shrink-0">
      {/* Left: App icon + title */}
      <div className="flex items-center gap-2 no-drag">
        <div className="w-5 h-5 text-hub-accent">
          <Gamepad2 size={18} />
        </div>
        <span className="text-sm font-semibold text-pz-text">{BRAND.name}</span>
        {version && (
          <span className="text-xs text-pz-muted ml-1">v{version}</span>
        )}
      </div>

      {/* the rest of the bar is what you grab to move the window. "Check for updates" lives in
          Settings: it's a once-a-month thing, not worth the most visible spot in the app */}
      <div className="flex-1" />

      {/* Right: server alerts, then the window controls (a browser on a headless host has no
          window to control: it shows which host it's on instead) */}
      <div className="flex items-center no-drag">
        <NotificationBell />
        {remote ? (<>
          {remote.role === 'view' && (
            <span className="ml-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium text-hub-warn border border-hub-warn/50 bg-hub-warn/10"
              title="This device can only look. Changes need a device with full access (on the host: kestrels-nest --set-role).">
              <Eye size={12} aria-hidden />View only
            </span>
          )}
          <span className="ml-2 px-2 py-0.5 rounded text-xs text-pz-muted border border-pz-border" title={`This browser is "${remote.device}", paired with the host at ${remote.host}`}>
            Remote: {remote.host}
          </span>
        </>) : (<>
        {!fullScreen && (<>
        <button
          onClick={() => window.hub.window.minimize()}
          className="w-10 h-10 flex items-center justify-center text-pz-muted hover:text-pz-text hover:bg-pz-border transition-colors"
          title="Minimize" aria-label="Minimize"
        >
          <Minus size={14} />
        </button>
        <button
          onClick={() => window.hub.window.maximize()}
          className="w-10 h-10 flex items-center justify-center text-pz-muted hover:text-pz-text hover:bg-pz-border transition-colors"
          title="Maximize" aria-label="Maximize"
        >
          <Square size={12} />
        </button>
        </>)}
        <button
          onClick={() => window.hub.window.close()}
          className="w-10 h-10 flex items-center justify-center text-pz-muted hover:text-white hover:bg-pz-red transition-colors"
          title="Close" aria-label="Close"
        >
          <X size={14} />
        </button>
        </>)}
      </div>
    </div>
  )
}
