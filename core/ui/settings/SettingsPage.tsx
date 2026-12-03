// The app's Settings page: a few app-wide things in plain words (technical bits behind
// "Details"), then each game's own section.

import { useEffect, useState, type ReactNode } from 'react'
import { FolderOpen, Power, LifeBuoy, Info, RefreshCw, Download, Sparkles, Gamepad2 } from 'lucide-react'
import { GAMES, gameById } from '../../../games/index'
import { GAME_UIS } from '../../../games/ui'
import { BRAND } from '../../../shared/brand'
import { triggerManualUpdateCheck } from '../components/UpdateBanner'
import CopyDiagnosticsButton from '../components/CopyDiagnosticsButton'
import { Details } from '../ds/Details'
import { Button, Card, CardHeader, Switch } from '../ds'
import { controllerOn, setControllerSupport } from '../gamepad'
import ErrorBoundary from '../components/ErrorBoundary'
import { GameIcon } from '../library/GameArt'
import { useShell } from '../store'
import AlertsSettings from '../notify/AlertsSettings'

interface CoreSettingsView { steamcmdDir: string; steamApiKey?: string; controllerSupport?: boolean }

// moved to the shared components; still exported from here for older imports
export { Details }

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader icon={icon} title={title} />
      <div className="space-y-3">{children}</div>
    </Card>
  )
}

export default function SettingsPage() {
  const { summaries, openWizard } = useShell()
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
        <h1 className="text-2xl font-semibold text-hub-text">Settings</h1>

        <Section icon={<Sparkles size={18} />} title="Setup guide">
          <p className="text-sm text-hub-subtext">The questions from the first start: what you want to do, and where to begin.</p>
          <Button icon={<Sparkles size={16} />} onClick={openWizard}>Open the setup guide</Button>
        </Section>

        <Section icon={<Power size={18} />} title="Startup">
          <label className="flex items-center gap-3 min-h-[40px] text-sm text-hub-text cursor-pointer">
            <input type="checkbox" className="w-4 h-4 accent-[#cba6f7]" checked={!!startup} disabled={startup === null || !!startupProblem}
              onChange={async e => setStartup(await window.hub.system.startWithWindows(e.target.checked))} />
            Start {BRAND.shortName} when I log in to {isLinux ? 'my computer' : 'Windows'}
          </label>
          <p className="text-xs text-hub-muted">Handy if you host servers that should come back after a restart. It starts minimized.</p>
          {startupProblem && <p className="text-xs text-hub-yellow">{startupProblem}</p>}
        </Section>

        <Section icon={<Gamepad2 size={18} />} title="Controller">
          <Switch checked={controllerOn(s)} disabled={!s}
            onChange={async on => { setControllerSupport(on); setS(await window.hub.appSettings.set({ controllerSupport: on })) }}
            label="Use a controller to move around the app"
            description="D-pad or left stick moves, A clicks, B goes back, LB and RB switch tabs. Turn it off if a pad, wheel or other device moves things by itself." />
        </Section>

        <AlertsSettings />

        <Section icon={<Download size={18} />} title="Downloads">
          <p className="text-sm text-hub-subtext">Game servers and mods are downloaded with Steam's free download tool. The app sets it up by itself the first time it's needed.</p>
          <Details>
            <p>Tool: SteamCMD, kept in <span className="font-mono select-text">{s?.steamcmdDir || '...'}</span></p>
            <Button size="sm" icon={<FolderOpen size={14} />} className="mt-1" onClick={pickDownloadsFolder}>Use another folder</Button>
          </Details>
        </Section>

        <Section icon={<LifeBuoy size={18} />} title="Help">
          <p className="text-sm text-hub-subtext">Something not working? Copy the diagnostics and paste them into your message. Passwords, addresses and Steam IDs are left out.</p>
          <div className="flex gap-2 flex-wrap">
            <CopyDiagnosticsButton className="btn-outline" />
            <Button icon={<FolderOpen size={16} />} onClick={() => window.hub.shell.openAppData()}>Open the app's data folder</Button>
          </div>
        </Section>

        <Section icon={<Info size={18} />} title="About">
          <p className="text-sm text-hub-subtext">{BRAND.name} {version && `v${version}`}</p>
          <Button icon={<RefreshCw size={16} />} onClick={() => triggerManualUpdateCheck?.()}>Check for updates</Button>
        </Section>

        {GAME_UIS.filter(u => u.SettingsPanel).map(u => {
          const game = gameById(u.id)!
          const Panel = u.SettingsPanel!
          return (
            <div key={u.id} className="space-y-3 pt-6">
              <h2 className="flex items-center gap-3 text-lg font-semibold text-hub-text">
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
