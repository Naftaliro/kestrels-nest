import { useEffect, useState } from 'react'
import { FolderOpen, HardDrive, Wrench, RefreshCw, Info, ExternalLink, CheckCircle, AlertCircle, Globe, Shield, Loader, KeyRound, Power } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import InstallRunner from '../components/InstallRunner'
import { buildOfBranch, shortVersion, steamSwitchSteps } from '../../shared/gameVersion'
import PlayitSetup from '../components/PlayitSetup'
import ModBackupsCard from '../components/ModBackupsCard'
import CommandBox from '../components/CommandBox'
import { isLinux, osText, fallbackServerDir, fallbackSteamCmdDir, linuxFirewallCommands } from '../lib/platform'
import { pzApi } from '../api'
import { Button, Details, Switch, buttonClass } from '../../../../core/ui/ds'

export default function AppSettings() {
  const { settings, setSettings, profiles } = useAppStore()
  const [installed, setInstalled] = useState<boolean | null>(null)
  const [mode, setMode] = useState<'install' | 'update'>('update')
  const [firewall, setFirewall] = useState<Awaited<ReturnType<typeof pzApi.network.firewallStatus>> | null>(null)
  const [fwBusy, setFwBusy] = useState(false)
  const [fwMsg, setFwMsg] = useState('')
  const [serverUpdate, setServerUpdate] = useState<ServerUpdateInfo | null>(null)
  const [branches, setBranches] = useState<SteamBranchOption[] | null>(null)
  const [branchMsg, setBranchMsg] = useState('')
  const [apiKey, setApiKey] = useState(settings?.steamApiKey || '')
  useEffect(() => { setApiKey(settings?.steamApiKey || '') }, [settings?.steamApiKey])

  const serverDir = settings?.serverInstallPath || fallbackServerDir()
  const advanced = !!settings?.advancedMode

  const refreshInstalled = () => pzApi.steamcmd.checkInstalled(serverDir).then(ok => {
    setInstalled(ok)
    setMode(ok ? 'update' : 'install')
  })

  // wait for the saved settings: before they load, serverDir is only the default folder, which
  // may be someone else's server
  const loaded = settings != null
  useEffect(() => { if (loaded) refreshInstalled() }, [serverDir, loaded])
  const refreshFirewall = () => pzApi.network.firewallStatus().then(setFirewall).catch(() => setFirewall(null))
  useEffect(() => { void refreshFirewall() }, [])
  const refreshUpdate = () => pzApi.steamcmd.checkUpdate(serverDir).then(setServerUpdate).catch(() => undefined)
  // asks Steam (through SteamCMD) only for a server that's installed
  useEffect(() => { if (loaded && installed) void refreshUpdate() }, [serverDir, installed, loaded])
  // Steam's list of game versions, only once someone opens the advanced options
  useEffect(() => {
    if (!advanced || branches) return
    pzApi.steamcmd.branches().then(r => setBranches(r.branches || [])).catch(() => setBranches([]))
  }, [advanced])

  const pickBranch = async (name: string) => {
    setBranchMsg('')
    const r = await pzApi.steamcmd.chooseBranch(serverDir, name === serverUpdate?.branch ? '' : name)
    if (!r.success) { setBranchMsg(r.message || "Couldn't pick that."); return }
    // new servers default to the build the branch is
    await update({ buildVersion: buildOfBranch(name) })
    await refreshUpdate()
  }

  const allowFirewall = async () => {
    setFwBusy(true)
    setFwMsg('')
    const r = await pzApi.network.addFirewallRule(serverDir)
    setFwBusy(false)
    await refreshFirewall()
    if (!r.success && r.message) setFwMsg(r.message)
  }

  const removeFirewall = async () => {
    setFwBusy(true)
    setFwMsg('')
    const r = await pzApi.network.removeFirewallRule()
    setFwBusy(false)
    await refreshFirewall()
    if (!r.success && r.message) setFwMsg(r.message)
  }

  const update = async (patch: Partial<NonNullable<typeof settings>>) => setSettings(await pzApi.settings.set(patch))

  const pickServerDir = async () => {
    const folder = await pzApi.dialog.openFolder()
    if (!folder) return
    const found = await pzApi.fs.findServerBat(folder)
    const dir = found.success && found.path ? found.path : folder
    await update({ serverInstallPath: dir })
    // keep existing servers pointed at the same install
    for (const p of profiles) {
      if (p.serverInstallPath === dir) continue
      // latest copy from disk, so this doesn't undo changes made since the list was loaded
      const latest = (await pzApi.profiles.get(p.id)) || p
      await pzApi.profiles.save({ ...latest, serverInstallPath: dir })
    }
    useAppStore.getState().setProfiles(await pzApi.profiles.list())
  }

  return (
    // a section of the app's Settings page (the shell has the page, startup and About)
    <div>
      <div className="space-y-4">

        <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><HardDrive size={18} className="text-hub-accent" aria-hidden /> Game server files</h3>
          <div className="space-y-1">
            <p className={`text-sm flex items-center gap-2 ${installed ? 'text-hub-success' : 'text-hub-warn'}`} role="status">
              {installed === null ? 'Looking for the server...' : installed
                ? <><CheckCircle size={16} aria-hidden /> The game server is installed</>
                : <><AlertCircle size={16} aria-hidden /> The game server isn't installed yet</>}
            </p>
            <Details label="Where it is">
              <p className="font-mono select-text break-all">{serverDir}</p>
              <Button size="sm" icon={<FolderOpen size={14} />} onClick={pickServerDir}>Use another folder</Button>
            </Details>
          </div>
          {serverUpdate?.installed && (
            <p className="text-xs text-hub-subtext">
              Game version <b className="text-hub-text">{shortVersion(serverUpdate.installedVersion) || `build ${serverUpdate.installed}`}</b>
              {' · '}{serverUpdate.branch === 'public' ? 'the normal version'
                : <span className="text-hub-info">{serverUpdate.branchLabel.startsWith(shortVersion(serverUpdate.installedVersion) || '-') ? serverUpdate.branchLabel.replace(/^\S+\s*/, '') || serverUpdate.branchLabel : serverUpdate.branchLabel}</span>}
              <span className="text-hub-muted"> (Steam branch {serverUpdate.branch}, build {serverUpdate.installed})</span>
            </p>
          )}
          {serverUpdate?.branchMissing ? (
            <p className="text-xs flex items-center gap-1 text-hub-danger">
              <AlertCircle size={12} /> Steam doesn't offer the "{serverUpdate.branch}" version anymore, so this install can't get updates. Pick another version below (Advanced).
            </p>
          ) : serverUpdate?.checked && (
            <p className={`text-xs flex items-center gap-1 ${serverUpdate.updateAvailable ? 'text-hub-warn' : 'text-hub-accent'}`}>
              {serverUpdate.updateAvailable
                ? <><AlertCircle size={12} /> A newer version is out{serverUpdate.latestVersion ? ` (${shortVersion(serverUpdate.latestVersion)})` : ''}, update it so friends on the new game version can join.</>
                : <><CheckCircle size={12} /> Up to date{serverUpdate.branch === 'public' ? ' with the latest game version' : ` on ${serverUpdate.branchLabel}`}</>}
            </p>
          )}
          {serverUpdate?.behindPublic && (
            <p className="text-xs text-hub-subtext flex items-start gap-1">
              <Info size={12} className="mt-0.5 flex-shrink-0 text-hub-info" />
              Players on the normal version{serverUpdate.publicVersion ? ` (${shortVersion(serverUpdate.publicVersion)})` : ''} can't join servers on this install. {steamSwitchSteps(serverUpdate.branch)}
            </p>
          )}
          {serverUpdate?.chosenBranch && (
            <p className="text-xs text-hub-warn flex items-center gap-1">
              <AlertCircle size={12} /> "Update server" switches it to {serverUpdate.chosenBranch === 'public' ? 'the normal version' : branches?.find(b => b.name === serverUpdate.chosenBranch)?.label || serverUpdate.chosenBranch}.
            </p>
          )}
          <Switch checked={settings?.askBeforeServerUpdate !== false} onChange={on => update({ askBeforeServerUpdate: on })}
            label="Ask before updating the game server"
            description={settings?.askBeforeServerUpdate !== false
              ? 'When the game gets an update, the server waits until you say so on its Overview. The worlds get backed up first.'
              : 'Updates go in by themselves at the next daily or mod update restart, with a backup first. Crash restarts never update.'} />
          {settings?.steamManaged ? (
            <p className="text-xs text-hub-subtext">This server came from your Steam library, so Steam keeps it updated. Open Steam to update "Project Zomboid Dedicated Server".</p>
          ) : (<>
          <p className="text-xs text-hub-subtext">
            When the game gets an update on Steam, update the server too, otherwise nobody can join. Stop your servers first, every world on this install gets backed up before the update.
          </p>
          <InstallRunner
            key={`${serverDir}-${settings?.buildVersion}-${mode}-${serverUpdate?.chosenBranch || ''}`}
            steamcmdDir={settings?.steamcmdDir || fallbackSteamCmdDir()}
            serverDir={serverDir}
            buildVersion={settings?.buildVersion || 'b42'}
            mode={mode}
            onDone={() => { void refreshInstalled(); void refreshUpdate() }}
          />
          </>)}
        </div>

        <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><Globe size={18} className="text-hub-accent" aria-hidden /> Let friends join from anywhere</h3>
          <PlayitSetup />
        </div>

        {isLinux() || firewall?.unsupported ? <LinuxFirewallCard ports={firewall?.ports || []} /> : <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><Shield size={18} className="text-hub-accent" aria-hidden /> Windows Firewall</h3>
          {firewall?.upToDate ? (
            <>
              <p className="text-sm text-hub-accent flex items-center gap-2">
                <CheckCircle size={14} /> The server is allowed through Windows Firewall
                {firewall.ports.length > 0 && !firewall.unknown && <span className="text-hub-subtext">(UDP {firewall.ports.join(', ')})</span>}
              </p>
              {firewall.anyRule && (
                <button onClick={removeFirewall} disabled={fwBusy} className={buttonClass('ghost', 'sm')}>
                  {fwBusy ? <Loader size={12} className="animate-spin" /> : null} Remove the rule (Windows will ask)
                </button>
              )}
            </>
          ) : (
            <>
              <p className="text-sm text-hub-subtext">
                {firewall?.oldRule
                  ? 'The rule from an older version opens every port of the server, including the admin console (RCON), to your network. Replace it with one that only opens the game ports.'
                  : firewall?.anyRule
                    ? "The rule doesn't cover all your servers' ports yet (they changed, or there's a new server). Update it so friends don't get blocked."
                    : "Windows blocks new programs from the network until you allow them. Do it once here and friends won't get blocked."}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={allowFirewall} disabled={fwBusy || !installed} className={buttonClass('primary', 'md')}>
                  {fwBusy ? <Loader size={14} className="animate-spin" /> : <Shield size={14} />}
                  {firewall?.oldRule ? ' Replace the rule (Windows will ask)' : firewall?.anyRule ? ' Update the rule (Windows will ask)' : ' Allow the server (Windows will ask)'}
                </button>
                {firewall?.anyRule && (
                  <button onClick={removeFirewall} disabled={fwBusy} className={buttonClass('ghost', 'sm')}>Remove the rule</button>
                )}
              </div>
            </>
          )}
          {fwMsg && <p className="text-xs text-hub-warn">{fwMsg}</p>}
        </div>}

        <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><KeyRound size={18} className="text-hub-accent" aria-hidden /> Steam Web API key (optional)</h3>
          <p className="text-sm text-hub-subtext">
            With your own key, installing a modpack also finds the mods each mod needs, even ones the pack forgot.
            Without one, the Mods tab still points out anything missing once the files are downloaded.
          </p>
          <div className="flex gap-2">
            <input
              type="password"
              aria-label="Steam Web API key"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              onBlur={() => { if (apiKey.trim() !== (settings?.steamApiKey || '')) update({ steamApiKey: apiKey.trim() }) }}
              className="input font-mono"
              placeholder="Paste your key here"
            />
            <button
              onClick={() => pzApi.shell.openExternal('https://steamcommunity.com/dev/apikey')}
              className={`${buttonClass('secondary', 'sm')} flex-shrink-0`}
            >
              <ExternalLink size={12} /> Get a free key
            </button>
          </div>
          <p className="text-xs text-hub-muted">
            On Steam's page, any domain name works (for example "localhost"). The key stays on this PC and is only sent to Steam.
          </p>
        </div>


        <ModBackupsCard />

        <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><Wrench size={18} className="text-hub-accent" aria-hidden /> Advanced mode</h3>
          <Switch checked={advanced} onChange={on => update({ advancedMode: on })} label="Show advanced options"
            description="Mod IDs, ports, raw config files, launch modes and Build 41. Most people never need these." />

          {advanced && (
            <div className="pt-2 space-y-3 border-t border-hub-border">
              <div>
                <label htmlFor="pz-branch" className="block text-sm font-medium text-hub-subtext mb-1.5">Game version (Steam branch)</label>
                {branches === null ? (
                  <p className="text-xs text-hub-muted flex items-center gap-2"><Loader size={12} className="animate-spin" /> Asking Steam which versions it has...</p>
                ) : branches.length === 0 ? (
                  <p className="text-xs text-hub-warn">Couldn't ask Steam which versions it has. Check your internet connection.</p>
                ) : (
                  <select
                    id="pz-branch"
                    value={serverUpdate?.chosenBranch || serverUpdate?.branch || (settings?.buildVersion === 'b41' ? 'legacy41' : 'public')}
                    onChange={e => pickBranch(e.target.value)}
                    className="input"
                  >
                    {branches.filter(b => !b.pwdRequired).map(b => (
                      <option key={b.name} value={b.name}>
                        {b.name === 'public' ? 'Latest (normal version)' : b.label}{b.version && !b.label.startsWith(shortVersion(b.version) || '-') ? ` · ${shortVersion(b.version)}` : ''}{b.description && b.name !== 'public' && !/fall-?back/i.test(b.description) ? ` · ${b.description}` : ''}
                      </option>
                    ))}
                    {serverUpdate?.branchMissing && <option value={serverUpdate.branch}>{serverUpdate.branch} (gone from Steam)</option>}
                  </select>
                )}
                {branchMsg && <p className="text-xs text-hub-danger mt-1">{branchMsg}</p>}
                <p className="text-xs text-hub-muted mt-1">
                  Which version of the game this install runs. Players need the same one. Picking another one switches the install on the next "Update server" (every world on it is backed up first), and sets the default for new servers.
                </p>
              </div>
              <p className="text-xs text-hub-muted">The download tool's folder and the app's data folder are under Downloads and Help at the top of this page.</p>
            </div>
          )}
        </div>

      </div>
    </div>
  )
}

// Linux: the app doesn't touch the firewall (that takes root). Most desktops don't have one on,
// so this only says what to run for the two common ones if you do
function LinuxFirewallCard({ ports }: { ports: number[] }) {
  const cmds = linuxFirewallCommands(ports)
  return (
    <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
      <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><Shield size={18} className="text-hub-accent" aria-hidden /> Firewall</h3>
      <p className="text-sm text-hub-subtext">
        Most Linux desktops don't block the server, so there's usually nothing to do here. If you turned on a firewall,
        open the game ports{ports.length > 0 && <> (UDP {ports.join(', ')})</>} with the one you use. It asks for your password,
        the app never does this for you.
      </p>
      {cmds && (
        <>
          <CommandBox label="ufw (Ubuntu, Mint, Pop!_OS)" command={cmds.ufw} />
          <CommandBox label="firewalld (Fedora, openSUSE)" command={cmds.firewalld} />
        </>
      )}
    </div>
  )
}

