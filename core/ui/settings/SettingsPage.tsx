// The app's Settings page: a few app-wide things in plain words (technical bits behind
// "Details"), then each game's own section.

import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { FolderOpen, Power, LifeBuoy, Info, RefreshCw, Download, Sparkles, Gamepad2, Router } from 'lucide-react'
import { GAMES, gameById } from '../../../games/index'
import { GAME_UIS } from '../../../games/ui'
import { BRAND } from '../../../shared/brand'
import { triggerManualUpdateCheck } from '../components/UpdateBanner'
import ReportProblemButton from '../report/ReportProblemButton'
import { Details } from '../ds/Details'
import { Button, Card, CardHeader, Switch } from '../ds'
import { controllerOn, setControllerSupport } from '../gamepad'
import { usePad, hintsOn } from '../pad/padStore'
import ErrorBoundary from '../components/ErrorBoundary'
import { GameIcon } from '../library/GameArt'
import { useShell } from '../store'
import AlertsSettings from '../notify/AlertsSettings'
import RemoteHostsSettings from '../remote/RemoteHostsSettings'

interface CoreSettingsView { steamcmdDir: string; steamApiKey?: string; controllerSupport?: boolean; controllerHints?: boolean; routerPorts?: boolean }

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
  const gameMode = usePad(p => p.gameMode)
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
      <div className="max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold text-hub-text">Settings</h1>

        <Section icon={<Sparkles size={18} />} title="Setup guide">
          <p className="text-sm text-hub-subtext">The questions from the first start: what you want to do, and where to begin.</p>
          <Button icon={<Sparkles size={16} />} onClick={openWizard}>Open the setup guide</Button>
        </Section>

        <Section icon={<Power size={18} />} title="Startup">
          <Switch checked={!!startup} disabled={startup === null || !!startupProblem}
            onChange={async on => setStartup(await window.hub.system.startWithWindows(on))}
            label={<>Start {BRAND.shortName} when I log in to {isLinux ? 'my computer' : 'Windows'}</>}
            description="Handy if you host servers that should come back after a restart. It starts minimized." />
          {startupProblem && <p className="text-xs text-hub-yellow">{startupProblem}</p>}
        </Section>

        <Section icon={<Gamepad2 size={18} />} title="Controller">
          <Switch checked={controllerOn(s)} disabled={!s}
            onChange={async on => { setControllerSupport(on); setS(await window.hub.appSettings.set({ controllerSupport: on })) }}
            label="Use a controller to move around the app"
            description="D-pad or left stick moves, A selects, B goes back, LB and RB switch tabs, the triggers scroll, Start opens Settings. Turn it off if a pad, wheel or other device moves things by itself." />
          <Switch checked={hintsOn(s)} disabled={!s || !controllerOn(s)}
            onChange={async on => { usePad.setState({ hintsOn: on }); setS(await window.hub.appSettings.set({ controllerHints: on })) }}
            label="Show the controller's buttons along the bottom"
            description="While you use a controller, a bar at the bottom says what each button does on that screen. It goes away when you use the mouse or keyboard." />
          {(gameMode.gameMode || gameMode.deck) && (
            <p className="text-sm text-hub-subtext">
              {gameMode.gameMode ? "Running in Steam's Game Mode" : 'Running on a Steam Deck'}: the app starts ready for the controller.
              To type, press A on a text box; if Steam's keyboard doesn't come up, press STEAM + X.
            </p>
          )}
        </Section>

        <Section icon={<Router size={18} />} title="Network">
          <Switch checked={!!s?.routerPorts} disabled={!s}
            onChange={async on => setS(await window.hub.appSettings.set({ routerPorts: on }))}
            label="Open my servers' ports on my router while they run"
            description="So friends outside your home can join without you forwarding ports by hand. Uses UPnP, only for a game's server ports, only while one of its servers runs; most home routers allow it. Each game's Server tab says whether it worked." />
        </Section>

        <AlertsSettings />

        <RemoteHostsSettings />

        <Section icon={<Download size={18} />} title="Downloads">
          <p className="text-sm text-hub-subtext">Game servers and mods are downloaded with Steam's free download tool. The app sets it up by itself the first time it's needed.</p>
          <Details>
            <p>Tool: SteamCMD, kept in <span className="font-mono select-text">{s?.steamcmdDir || '...'}</span></p>
            <Button size="sm" icon={<FolderOpen size={14} />} className="mt-1" onClick={pickDownloadsFolder}>Use another folder</Button>
          </Details>
        </Section>

        <Section icon={<LifeBuoy size={18} />} title="Help">
          <p className="text-sm text-hub-subtext">Something not working? Make a report for whoever helps you, or for us. Passwords, addresses and names are taken out, and you see all of it before it goes anywhere.</p>
          <div className="flex gap-2 flex-wrap">
            <ReportProblemButton variant="primary" />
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
              <ErrorBoundary><Suspense fallback={null}><Panel /></Suspense></ErrorBoundary>
            </div>
          )
        })}
        {GAMES.length > GAME_UIS.length && <p className="text-xs text-hub-muted pt-2">More games get their settings here as they're added.</p>}
      </div>
    </div>
  )
}
