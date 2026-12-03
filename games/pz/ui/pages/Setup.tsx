import { useEffect, useState } from 'react'
import { FolderOpen, ArrowRight, CheckCircle, HardDrive, Shield, Globe, Gamepad2 } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import InstallRunner from '../components/InstallRunner'
import PlayitSetup from '../components/PlayitSetup'
import { isLinux, fallbackServerDir, fallbackSteamCmdDir } from '../lib/platform'
import { pzApi } from '../api'
import { Button, Card, CardHeader, Details, Field, Stepper, inputClass } from '../../../../core/ui/ds'
import { SPOTLIGHT } from '../../../../shared/games/ui'

type Step = 'install' | 'finish'

const STEPS: Array<{ id: Step | 'create'; label: string }> = [
  { id: 'install', label: 'Get the server' },
  { id: 'finish', label: 'Let friends in' },
  { id: 'create', label: 'Create your server' },
]

// Before the first server: get the server program (or use the one in the Steam library), then
// two optional "make it reachable" bits, then on to "Create a server". Being on the Server tab
// already means hosting (the setup guide asked "play, host or join?"), so this doesn't ask again.
// Everything here can be redone in Settings.
export default function Setup() {
  const { settings, setSettings, setActiveView } = useAppStore()
  const [step, setStep] = useState<Step>('install')
  const [serverDir, setServerDir] = useState(settings?.serverInstallPath || fallbackServerDir())
  const [alreadyThere, setAlreadyThere] = useState(false)
  const [steamDir, setSteamDir] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [firewallDone, setFirewallDone] = useState(false)
  const [fwBusy, setFwBusy] = useState(false)
  const [fwMsg, setFwMsg] = useState('')
  const [showPlayit, setShowPlayit] = useState(false)

  useEffect(() => { pzApi.steamcmd.findSteamInstall().then(setSteamDir).catch(() => undefined) }, [])

  const checkExisting = async (dir = serverDir) => {
    setChecking(true)
    setAlreadyThere(await pzApi.steamcmd.checkInstalled(dir).catch(() => false))
    setChecking(false)
  }
  useEffect(() => { void checkExisting() }, [])

  const pickFolder = async () => {
    const folder = await pzApi.dialog.openFolder()
    if (!folder) return
    // pointed at an existing install (or a folder containing one)? use that
    const found = await pzApi.fs.findServerBat(folder)
    setServerDir(found.success && found.path ? found.path : folder)
    setAlreadyThere(!!found.success)
  }

  const useServer = async (dir: string, steamManaged: boolean) => {
    setSettings(await pzApi.settings.set({ serverInstallPath: dir, steamManaged }))
    setServerDir(dir)
    pzApi.network.firewallStatus().then(r => setFirewallDone(r.exists)).catch(() => undefined)
    setStep('finish')
  }

  const allowFirewall = async () => {
    setFwBusy(true)
    setFwMsg('')
    const r = await pzApi.network.addFirewallRule(serverDir)
    setFwBusy(false)
    setFirewallDone(r.success)
    if (!r.success) setFwMsg(r.message || "That didn't work, you can try again later in Settings.")
  }

  const finish = async () => {
    setSettings(await pzApi.settings.set({ setupComplete: true, role: 'host' }))
    setActiveView('create')
  }

  // the one button the setup guide points at ("Next step: Create your server") on this page
  const spot = SPOTLIGHT.createServer

  return (
    <div className="h-full overflow-y-auto px-6 py-8 max-[1279px]:px-4 fade-in">
      <div className="max-w-xl mx-auto space-y-6">
        <Stepper steps={STEPS} current={step} onStep={id => { if (id === 'install') setStep('install') }} />

        {step === 'install' && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-semibold text-hub-text">First, get the game server</h1>
              <p className="text-sm text-hub-subtext mt-1">
                It's the free program that runs your world, separate from the game you play. You only do this once.
              </p>
            </div>

            {steamDir && (
              <Card tone="success" className="space-y-3">
                <CardHeader icon={<Gamepad2 size={20} />} title="It's already in your Steam library"
                  subtitle="Use that one: no download, and Steam keeps it updated for you." />
                <Button variant="primary" size="lg" block spotlight={spot} iconRight={<ArrowRight size={18} />} onClick={() => useServer(steamDir, true)}>Use that one</Button>
                <Details label="Where it is"><p className="font-mono select-text break-all">{steamDir}</p></Details>
              </Card>
            )}

            <Card className="space-y-4">
              <CardHeader icon={<HardDrive size={20} />} title={steamDir ? 'Or download a separate copy' : 'Download it'}
                subtitle="About 7 GB, plus room for mods. Takes a while on a slow connection." />
              {checking ? null : alreadyThere ? (
                <div className="space-y-3">
                  <p className="text-sm text-hub-success flex items-center gap-2" role="status"><CheckCircle size={16} aria-hidden /> There's a server installed there already.</p>
                  <Button variant={steamDir ? 'secondary' : 'primary'} size="lg" block spotlight={steamDir ? undefined : spot} iconRight={<ArrowRight size={18} />} onClick={() => useServer(serverDir, false)}>Use it</Button>
                </div>
              ) : (
                <InstallRunner
                  steamcmdDir={settings?.steamcmdDir || fallbackSteamCmdDir()}
                  serverDir={serverDir}
                  buildVersion="b42"
                  mode="install"
                  spotlight={steamDir ? undefined : spot}
                  onDone={() => useServer(serverDir, false)}
                />
              )}
              <Details label="Put it somewhere else">
                <Field label="Folder for the server">
                  {id => (
                    <div className="flex gap-2">
                      <input id={id} value={serverDir} onChange={e => { setServerDir(e.target.value); setAlreadyThere(false) }} onBlur={() => checkExisting()} className={inputClass('font-mono text-xs')} />
                      <Button icon={<FolderOpen size={16} />} onClick={pickFolder}>Pick</Button>
                    </div>
                  )}
                </Field>
                <p className="text-hub-muted">The default is fine for most people.</p>
              </Details>
            </Card>

            <p className="text-sm text-hub-subtext">
              Only want to join a friend?{' '}
              <Button variant="link" onClick={() => setActiveView('play')}>Go to Play</Button>, nothing to install.
            </p>
          </div>
        )}

        {step === 'finish' && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-semibold text-hub-text">Almost done</h1>
              <p className="text-sm text-hub-subtext mt-1">Two quick things so your friends can actually get in. You can skip both and do them later in Settings.</p>
            </div>

            {isLinux() ? (
              <Card>
                <CardHeader icon={<Shield size={20} />} title="Firewall"
                  subtitle="Most Linux desktops don't block the server, so there's usually nothing to do. If you turned on a firewall, Settings has the command that opens the server's ports." />
              </Card>
            ) : (
              <Card className="space-y-3">
                <CardHeader icon={<Shield size={20} />} title="Allow it through Windows Firewall"
                  subtitle={firewallDone ? undefined : <>Windows blocks new programs from the internet until you say it's OK. Click this and choose <b className="text-hub-text">Yes</b> when Windows asks.</>} />
                {firewallDone ? (
                  <p className="text-sm text-hub-success flex items-center gap-2" role="status"><CheckCircle size={16} aria-hidden /> Done</p>
                ) : (
                  <>
                    <Button loading={fwBusy} icon={<Shield size={16} />} onClick={allowFirewall}>Allow the server</Button>
                    {fwMsg && <p className="text-sm text-hub-warn" role="alert">{fwMsg}</p>}
                  </>
                )}
              </Card>
            )}

            <Card className="space-y-3">
              <CardHeader icon={<Globe size={20} />} title="Friends outside your house?"
                subtitle={showPlayit ? undefined : 'Normally that means changing settings on your router. playit.gg (free) skips all of that and gives you an address that just works.'} />
              {showPlayit ? <PlayitSetup /> : <Button onClick={() => setShowPlayit(true)}>Set up playit.gg</Button>}
            </Card>

            <Button variant="primary" size="lg" block spotlight={spot} iconRight={<ArrowRight size={18} />} onClick={finish}>Create your server</Button>
          </div>
        )}
      </div>
    </div>
  )
}
