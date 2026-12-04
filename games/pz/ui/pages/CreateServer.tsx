import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Lock, Users, Skull, Package, Play, Loader, FileUp } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { PRESETS, loadPresets } from '../lib/presets'
import type { PresetKey } from '../lib/presets'
import { deepMerge, type SettingsTree } from '../../shared/gameConfig'
import { MODDED_PRESETS, presetProfileMods } from '../lib/modPresets'
import { saveProfile, RECOMMENDED_MEMORY_MB } from '../lib/profile'
import { downloadAndScan } from '../lib/mods'
import { suggestPassword, publicIni, type ServerPack } from '../../shared/serverPack'
import ConfirmDialog from '../../../../core/ui/components/ConfirmDialog'
import { useLeaveGuard } from '../lib/leaveGuard'
import { steamImageUrl } from '../../../../shared/steam/workshopItem'
import { freeGamePort, freeRconPort } from '../../shared/ports'
import { fallbackServerDir } from '../lib/platform'
import { ModdedPresetList, ReadyToBuild } from '../components/ModdedPresets'
import { pzApi } from '../api'
import { Button, Card, Field, Stepper, Switch, inputClass } from '../../../../core/ui/ds'
import { ServerListingChoice } from '../../../../core/ui/game/ServerListing'
import { DEFAULT_VISIBILITY } from '../../../../shared/games/listing'
import type { ServerVisibility } from '../../../../shared/games/types'
import { PZ_LISTING, pzPublic } from '../../shared/listing'

type Step = 0 | 1 | 2

// Three questions and you have a server. Everything else gets sensible defaults
// and can be changed later in Settings.
export default function CreateServer() {
  const { settings, profiles, openServer, setActiveView } = useAppStore()
  const [step, setStep] = useState<Step>(0)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  // "Who can find this server?": Public= in the .ini, "Just friends" unless picked
  const [visibility, setVisibility] = useState<ServerVisibility>(DEFAULT_VISIBILITY)
  const [maxPlayers, setMaxPlayers] = useState(8)
  const [preset, setPreset] = useState<PresetKey>('Apocalypse')
  // the game's own preset files, from the server install
  const [presets, setPresets] = useState<Partial<Record<PresetKey, SettingsTree>>>({})
  useEffect(() => { loadPresets(settings?.serverInstallPath).then(setPresets) }, [settings?.serverInstallPath])
  // a ready-made modded server brings its mods and settings; its sandbox goes on top of the difficulty
  const [moddedKey, setModdedKey] = useState<string | null>(null)
  const modded = MODDED_PRESETS.find(p => p.key === moddedKey)
  // the server install's build, to compare with the build the presets were checked on
  const [serverBuild, setServerBuild] = useState<string | null>(null)
  useEffect(() => {
    if (!settings?.serverInstallPath) return
    pzApi.mods.serverBuild(settings.serverInstallPath).then(r => setServerBuild(r.buildId || null)).catch(() => undefined)
  }, [settings?.serverInstallPath])
  const [pvp, setPvp] = useState(false)
  const [creating, setCreating] = useState(false)
  const [memory, setMemory] = useState(RECOMMENDED_MEMORY_MB)

  // don't ask for more memory than the PC can spare
  useEffect(() => {
    pzApi.system.info().then(({ totalMemMb }) => {
      const spare = totalMemMb - 4096
      setMemory(Math.max(4096, Math.min(RECOMMENDED_MEMORY_MB, Math.floor(spare / 1024) * 1024)))
    }).catch(() => undefined)
  }, [])

  const nameTaken = profiles.some(p => p.name.trim().toLowerCase() === name.trim().toLowerCase())
  const nameOk = name.trim().length > 0 && name.length <= 50 && !nameTaken

  // each server needs its own ports, so step past ones in use by other profiles
  const nextPort = () => freeGamePort(profiles)
  const nextRconPort = () => freeRconPort(profiles)

  // Host a copy of someone's server from their server pack: same mods, fix mods and settings
  const [packError, setPackError] = useState('')
  // settings the app left out of a pack (not safe to write into the server files), asked about first
  const [leftOut, setLeftOut] = useState<{ pack: ServerPack; path: string; dropped: string[] } | null>(null)
  const copyPack = async () => {
    setPackError('')
    const r = await pzApi.client.openPackForHost()
    if (!r.success) { setPackError(r.message || "Couldn't open that pack."); return }
    if (r.cancelled || !r.pack?.host || !r.path) return
    if (r.droppedSettings?.length) { setLeftOut({ pack: r.pack, path: r.path, dropped: r.droppedSettings }); return }
    await checkVersion(r.pack, r.path)
  }

  // their server on another game version than this PC's server install: say so before making
  // a copy that can't load their world or that their players can't join
  const [versionWarn, setVersionWarn] = useState<{ pack: ServerPack; path: string; text: string } | null>(null)
  const checkVersion = async (pack: ServerPack, path: string) => {
    const theirs = pack.server.game?.branch
    const mine = theirs ? await pzApi.steamcmd.checkUpdate(settings?.serverInstallPath || fallbackServerDir()).catch(() => null) : null
    if (theirs && mine?.installed && mine.branch !== theirs) {
      const name = (b: string) => (b === 'public' ? 'the normal version' : `the "${b}" version`)
      setVersionWarn({
        pack, path,
        text: `Their server runs ${pack.server.game?.version ? `game ${pack.server.game.version}, ` : ''}${name(theirs)}. Your game server is on ${name(mine.branch)}. To match, pick it in App settings → Advanced → Game version and update the server, before or after making the copy.`,
      })
      return
    }
    await hostCopy(pack, path)
  }

  const hostCopy = async (pack: ServerPack, path: string) => {
    const host = pack.host!
    setCreating(true)
    try {
      let copyName = pack.server.name.slice(0, 44)
      for (let n = 2; profiles.some(p => p.name.toLowerCase() === copyName.toLowerCase()); n++) copyName = `${pack.server.name.slice(0, 44)} ${n}`
      const port = nextPort()
      const saved = await saveProfile({
        id: '',
        name: copyName,
        description: `Copied from a server pack made ${new Date(pack.createdAt).toLocaleDateString()}`,
        buildVersion: pack.server.build,
        serverInstallPath: settings?.serverInstallPath || fallbackServerDir(),
        worldSavePath: '',
        port,
        udpPort: port + 1,
        // their PC might have more memory to spare than this one
        memory: Math.min(host.memory || memory, memory),
        adminPassword: suggestPassword(),
        // the pack's password is for joining their server, the copy gets one of its own
        serverPassword: pack.server.password ? suggestPassword() : '',
        maxPlayers: host.maxPlayers,
        mods: host.mods.map(m => ({ workshopId: m.workshopId, modId: m.modId, name: m.name, thumbnailUrl: steamImageUrl(m.thumbnailUrl) })),
        mapOrder: host.mapOrder,
        launchMode: 'managed',
        iniSettings: {
          // nothing private from their server (passwords, ports, ids): the copy makes its own
          ...publicIni(host.ini),
          ...(host.baseMap ? { Map: host.baseMap } : {}),
          PublicName: copyName,
          // their server being listed doesn't make the copy listed: the question on this page decides
          Public: pzPublic(visibility),
          RCONPort: nextRconPort(),
        },
        sandboxSettings: host.sandbox,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      if (pack.localMods.length > 0) {
        const fixes = await pzApi.client.installPackFixes(path, saved.worldSavePath)
        if (!fixes.success) setPackError(`The server was made, but its fix mods couldn't be installed: ${fixes.message}`)
      }
      const workshopIds = host.mods.map(m => m.workshopId).filter(Boolean)
      if (workshopIds.length > 0) void downloadAndScan(saved.id, workshopIds)
      openServer(saved.id, 'mods')
    } catch (e) {
      setPackError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  const [createError, setCreateError] = useState('')
  const create = async (thenMods: boolean) => {
    setCreating(true)
    setCreateError('')
    try {
      const port = nextPort()
      // the difficulty picked on the step before, from the game's own files (none found: the
      // game uses its defaults, which is Apocalypse), with the preset's few changes on top
      const difficulty = (presets[preset] || {}) as SettingsTree
      const sandbox = modded ? deepMerge(difficulty, modded.sandboxSettings as SettingsTree) : difficulty
      const saved = await saveProfile({
        id: '',
        name: name.trim(),
        description: modded ? `${modded.label}: ${modded.tagline}` : '',
        buildVersion: modded?.buildVersion || settings?.buildVersion || 'b42',
        serverInstallPath: settings?.serverInstallPath || fallbackServerDir(),
        worldSavePath: '',
        port,
        udpPort: port + 1,
        memory,
        adminPassword: suggestPassword(),
        serverPassword: password,
        maxPlayers,
        mods: modded ? presetProfileMods(modded) : [],
        launchMode: 'managed',
        iniSettings: {
          ...(modded?.iniSettings || {}),
          // what was asked on the first page wins over the preset
          PVP: pvp,
          Public: pzPublic(visibility),
          PublicName: name.trim(),
          Open: true,
          // each server gets its own RCON port so two can run side by side
          RCONPort: nextRconPort(),
        },
        sandboxSettings: sandbox,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      if (modded) {
        // keep a copy of every mod as it downloads (App settings → Mod backups), so a known-good
        // version is there if a mod gets pulled or an update breaks it. Turned on before the
        // downloads start, the copies are made right after each one
        const backups = await pzApi.modBackups.status().catch(() => null)
        if (backups?.success && !backups.enabled) {
          await pzApi.modBackups.configure({ enabled: true })
          if (settings) useAppStore.getState().setSettings({ ...settings, modBackups: true })
        }
        // if this fails, the pre-start check names the missing fix mod when Start is pressed
        if (modded.localMods.length > 0) await pzApi.mods.installLocal(modded.localMods, saved.worldSavePath)
        void downloadAndScan(saved.id, modded.mods.map(m => m.workshopId).filter(Boolean))
      }
      openServer(saved.id, thenMods || modded ? 'mods' : 'overview')
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  const steps = [{ id: '0', label: 'Name' }, { id: '1', label: 'Difficulty' }, { id: '2', label: 'Mods' }]

  // once something's typed or picked, mouse back/forward and Cancel ask before throwing it away
  const touched = step > 0 || !!name || !!password || pvp || visibility !== DEFAULT_VISIBILITY || !!moddedKey || preset !== 'Apocalypse' || maxPlayers !== 8
  const [leaveOpen, setLeaveOpen] = useState(false)
  const leaveGuard = useLeaveGuard(touched && !creating, () => setLeaveOpen(true))

  return (
    <div className="h-full overflow-y-auto px-6 py-8 max-[1279px]:px-4 fade-in">
      <div className="max-w-xl mx-auto">
        <Stepper steps={steps} current={String(step)} onStep={id => setStep(Number(id) as Step)} className="mb-8" />

        {step === 0 && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-semibold text-hub-text">What should your server be called?</h1>
              <p className="text-sm text-hub-subtext mt-1">Players see it in the game.</p>
            </div>
            <Field label="Server name" error={nameTaken ? 'You already have a server with that name.' : undefined}>
              {id => (
                <input
                  id={id}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && nameOk) setStep(1) }}
                  className={inputClass('h-12 text-base')}
                  placeholder="e.g. Friday Night Apocalypse"
                  autoFocus
                  maxLength={50}
                />
              )}
            </Field>

            <ServerListingChoice listing={PZ_LISTING} value={visibility} onChange={setVisibility} />

            <Card className="space-y-5">
              <Field label="Password (optional)" icon={<Lock size={14} />} hint="Leave it empty and anyone with the address can join.">
                {id => <input id={id} value={password} onChange={e => setPassword(e.target.value)} className={inputClass()} placeholder="No password" />}
              </Field>
              <Field label={<>Max players: <span className="text-hub-text tabular-nums">{maxPlayers}</span></>} icon={<Users size={14} />}>
                {id => <input id={id} type="range" min={2} max={32} value={maxPlayers} onChange={e => setMaxPlayers(Number(e.target.value))} className="w-full" />}
              </Field>
              <Switch checked={pvp} onChange={setPvp} label="Players can hurt each other (PvP)" description="Off: zombies are the only danger." />
            </Card>

            <div className="flex justify-between">
              <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => (touched ? setLeaveOpen(true) : setActiveView('home'))}>Cancel</Button>
              <Button variant="primary" iconRight={<ArrowRight size={16} />} disabled={!nameOk} onClick={() => setStep(1)}>Next</Button>
            </div>

            <div className="border-t border-hub-border pt-5">
              <button onClick={copyPack} disabled={creating} className="bg-hub-card border border-hub-border rounded-xl p-4 text-left w-full hover:border-hub-accent transition-colors flex items-center gap-4 disabled:opacity-50">
                <FileUp size={22} className="text-hub-accent flex-shrink-0" aria-hidden />
                <div className="flex-1">
                  <div className="font-semibold text-hub-text">Copy a friend's server instead</div>
                  <div className="text-sm text-hub-subtext">Got a server pack from someone? Host the same server: their mods, fixes and settings, with a fresh world.</div>
                </div>
                {creating ? <Loader size={16} className="animate-spin text-hub-muted" aria-hidden /> : <ArrowRight size={16} className="text-hub-muted" aria-hidden />}
              </button>
              {packError && <p className="text-sm text-hub-danger mt-2" role="alert">{packError}</p>}
              <ConfirmDialog
                isOpen={!!leftOut}
                title="Some settings were left out"
                message={leftOut ? `${leftOut.dropped.length} setting${leftOut.dropped.length === 1 ? '' : 's'} in this pack ${leftOut.dropped.length === 1 ? "isn't" : "aren't"} a normal server setting, so ${leftOut.dropped.length === 1 ? "it won't" : "they won't"} be copied: ${leftOut.dropped.slice(0, 5).join(', ')}${leftOut.dropped.length > 5 ? ', ...' : ''}. Only use packs from people you trust.` : ''}
                confirmLabel="Host it without those"
                onConfirm={() => { const l = leftOut; setLeftOut(null); if (l) void checkVersion(l.pack, l.path) }}
                onCancel={() => setLeftOut(null)}
              />
              <ConfirmDialog
                isOpen={!!versionWarn}
                title="Different game version"
                message={versionWarn?.text || ''}
                confirmLabel="Make the copy anyway"
                onConfirm={() => { const v = versionWarn; setVersionWarn(null); if (v) void hostCopy(v.pack, v.path) }}
                onCancel={() => setVersionWarn(null)}
              />
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-semibold text-hub-text">How hard should it be?</h1>
              <p className="text-sm text-hub-subtext mt-1">You can fine-tune everything later.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.keys(presets).length === 0 && (
                <p className="text-sm text-hub-subtext sm:col-span-2">The game's presets aren't in the server files, so the server starts with the normal game settings. You can change them later.</p>
              )}
              {(Object.keys(PRESETS) as PresetKey[]).filter(k => presets[k]).map(key => (
                <button
                  key={key}
                  onClick={() => setPreset(key)}
                  aria-pressed={preset === key}
                  className={`border rounded-xl p-4 text-left transition-colors ${preset === key ? 'border-hub-accent bg-hub-accent/10' : 'bg-hub-card border-hub-border hover:border-hub-surface2'}`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <Skull size={14} className={preset === key ? 'text-hub-accent' : 'text-hub-muted'} />
                    <span className="font-semibold text-hub-text">{PRESETS[key].label}</span>
                    {key === 'Apocalypse' && <span className="text-xs text-hub-accent ml-auto">Default</span>}
                  </div>
                  <p className="text-xs text-hub-subtext">{PRESETS[key].blurb}</p>
                </button>
              ))}
            </div>
            <div className="flex justify-between">
              <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => setStep(0)}>Back</Button>
              <Button variant="primary" iconRight={<ArrowRight size={16} />} onClick={() => setStep(2)}>Next</Button>
            </div>
          </div>
        )}

        {step === 2 && modded && (
          <ReadyToBuild
            preset={modded}
            difficulty={presets[preset] ? PRESETS[preset].label : undefined}
            serverBuild={serverBuild}
            backupsOn={!!settings?.modBackups}
            creating={creating}
            error={createError}
            onCreate={() => create(true)}
            onBack={() => setModdedKey(null)}
          />
        )}

        {step === 2 && !modded && (
          <div className="space-y-5">
            <div>
              <h1 className="text-2xl font-semibold text-hub-text">Want any mods?</h1>
              <p className="text-sm text-hub-subtext mt-1">
                Mods get downloaded automatically, and your friends' games grab them when they join. You can always add or remove them later.
              </p>
            </div>
            <ModdedPresetList presets={MODDED_PRESETS} serverBuild={serverBuild} onPick={setModdedKey} />
            <div className="grid grid-cols-1 gap-3">
              <button onClick={() => create(true)} disabled={creating} className="bg-hub-card border border-hub-border rounded-xl p-5 text-left hover:border-hub-accent transition-colors flex items-center gap-4 disabled:opacity-50">
                <Package size={24} className="text-hub-accent flex-shrink-0" aria-hidden />
                <div className="flex-1">
                  <div className="font-semibold text-hub-text">I'll pick my own mods</div>
                  <div className="text-sm text-hub-subtext">Opens the Steam Workshop right here in the app</div>
                </div>
                <ArrowRight size={16} className="text-hub-muted" aria-hidden />
              </button>
              <button onClick={() => create(false)} disabled={creating} className="bg-hub-card border border-hub-border rounded-xl p-5 text-left hover:border-hub-accent transition-colors flex items-center gap-4 disabled:opacity-50">
                <Play size={24} className="text-hub-accent flex-shrink-0" aria-hidden />
                <div className="flex-1">
                  <div className="font-semibold text-hub-text">No mods, just the normal game</div>
                  <div className="text-sm text-hub-subtext">Your server is ready to start right away</div>
                </div>
                <ArrowRight size={16} className="text-hub-muted" aria-hidden />
              </button>
            </div>
            {creating && <p className="text-sm text-hub-subtext flex items-center gap-2" role="status"><Loader size={14} className="animate-spin" aria-hidden /> Creating your server...</p>}
            {createError && <p className="text-sm text-hub-danger" role="alert">{createError}</p>}
            <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => setStep(1)}>Back</Button>
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={leaveOpen}
        title="Leave without making the server?"
        message="What you've filled in so far will be lost."
        confirmLabel="Leave"
        danger
        onConfirm={() => { setLeaveOpen(false); if (!leaveGuard.leave()) setActiveView('home') }}
        onCancel={() => { setLeaveOpen(false); leaveGuard.stay() }}
      />
    </div>
  )
}
