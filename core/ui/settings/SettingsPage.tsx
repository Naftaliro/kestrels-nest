// The app's Settings page: a few app-wide things in plain words (technical bits behind
// "Details"), then each game's own section.

import { useEffect, useState, type ReactNode } from 'react'
import { FolderOpen, Power, LifeBuoy, Info, RefreshCw, ChevronDown, Download } from 'lucide-react'
import { GAMES, gameById } from '../../../games/index'
import { GAME_UIS } from '../../../games/ui'
import { BRAND } from '../../../shared/brand'
import { triggerManualUpdateCheck } from '../components/UpdateBanner'
import CopyDiagnosticsButton from '../components/CopyDiagnosticsButton'
import ErrorBoundary from '../components/ErrorBoundary'
import { GameIcon } from '../library/Library'
import { useShell } from '../store'

interface CoreSettingsView { steamcmdDir: string; steamApiKey?: string }

export function Details({ children, label = 'Details' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button className="text-xs text-hub-muted hover:text-hub-text flex items-center gap-1" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} /> {label}
      </button>
      {open && <div className="mt-2 text-xs text-hub-subtext space-y-1 fade-in">{children}</div>}
    </div>
  )
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="card p-5 space-y-3">
      <h3 className="text-sm font-semibold text-hub-text flex items-center gap-2">{icon} {title}</h3>
      {children}
    </section>
  )
}

export default function SettingsPage() {
  const { summaries } = useShell()
  const [s, setS] = useState<CoreSettingsView | null>(null)
  const [startup, setStartup] = useState<boolean | null>(null)
  const [startupProblem, setStartupProblem] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  const isLinux = window.hub.platform.os === 'linux'

  useEffect(() => {
    window.hub.appSettings.get().then(setS)
    window.hub.system.startWithWindows().then(setStartup).catch(() => setStartup(null))
    window.hub.system.startupProblem().then(setStartupProblem).catch(() => undefined)
    window.hub.updater.getVersion().then((v: { version: string }) => setVersion(v.version)).catch(() => undefined)
  }, [])

  const pickDownloadsFolder = async () => {
    const dir = await window.hub.dialog.openFolder()
    if (dir) setS(await window.hub.appSettings.set({ steamcmdDir: dir }))
  }

  return (
    <div className="h-full overflow-y-auto p-6 fade-in">
      <div className="max-w-2xl mx-auto space-y-4">
        <h1 className="text-xl font-semibold text-hub-text">Settings</h1>

        <Section icon={<Power size={14} />} title="Startup">
          <label className="flex items-center gap-2 text-sm text-hub-text">
            <input type="checkbox" checked={!!startup} disabled={startup === null || !!startupProblem}
              onChange={async e => setStartup(await window.hub.system.startWithWindows(e.target.checked))} />
            Start {BRAND.shortName} when I log in to {isLinux ? 'my computer' : 'Windows'}
          </label>
          <p className="text-xs text-hub-muted">Handy if you host servers that should come back after a restart. It starts minimized.</p>
          {startupProblem && <p className="text-xs text-hub-yellow">{startupProblem}</p>}
        </Section>

        <Section icon={<Download size={14} />} title="Downloads">
          <p className="text-sm text-hub-subtext">Game servers and mods are downloaded with Steam's free download tool. The app sets it up by itself the first time it's needed.</p>
          <Details>
            <p>Tool: SteamCMD, kept in <span className="font-mono select-text">{s?.steamcmdDir || '...'}</span></p>
            <button className="btn-outline text-xs py-1 mt-1" onClick={pickDownloadsFolder}><FolderOpen size={12} /> Use another folder</button>
          </Details>
        </Section>

        <Section icon={<LifeBuoy size={14} />} title="Help">
          <p className="text-sm text-hub-subtext">Something not working? Copy the diagnostics and paste them into your message. Passwords, addresses and Steam IDs are left out.</p>
          <div className="flex gap-2 flex-wrap">
            <CopyDiagnosticsButton />
            <button className="btn-outline text-xs" onClick={() => window.hub.shell.openAppData()}><FolderOpen size={12} /> Open the app's data folder</button>
          </div>
        </Section>

        <Section icon={<Info size={14} />} title="About">
          <p className="text-sm text-hub-subtext">{BRAND.name} {version && `v${version}`}</p>
          <button onClick={() => triggerManualUpdateCheck?.()} className="btn-outline text-xs"><RefreshCw size={12} /> Check for updates</button>
        </Section>

        {GAME_UIS.filter(u => u.SettingsPanel).map(u => {
          const game = gameById(u.id)!
          const Panel = u.SettingsPanel!
          return (
            <div key={u.id} className="space-y-3 pt-4">
              <h2 className="flex items-center gap-2 text-base font-semibold text-hub-text">
                <GameIcon game={game} size={24} installed={summaries[u.id]?.installed} /> {game.name}
              </h2>
              <ErrorBoundary><Panel /></ErrorBoundary>
            </div>
          )
        })}
        {GAMES.length > GAME_UIS.length && <p className="text-xs text-hub-muted pt-2">More games get their settings here as they're added.</p>}
      </div>
    </div>
  )
}
