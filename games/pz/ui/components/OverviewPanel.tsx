import { useEffect, useState } from 'react'
import {
  RotateCcw, Copy, CheckCircle, Users, Globe, Home as HomeIcon, Lock, Shield, ChevronDown, ChevronRight,
  AlertTriangle, X, FolderOpen, Trash2, Loader, Wifi, Package, MemoryStick, MessageSquare, Zap,
  UserX, Ban, Crown, Archive, History, Radar, Download, Eye, EyeOff, XCircle,
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import type { ServerProfile } from '../store/useAppStore'
import StartButton from './StartButton'
import ConfirmDialog from '../../../../core/ui/components/ConfirmDialog'
import RollbackDialog from './RollbackDialog'
import GameUpdateCard from './GameUpdateCard'
import { getServerName, dataPath, patchProfile, formatBytes, everyMinutes } from '../lib/profile'
import { applyFix, inviteMessage, splitAddress } from '../lib/fixes'
import { PLAYIT_INTEGRATION } from '../lib/features'
import { steamSwitchSteps } from '../../shared/gameVersion'
import { useBusyFor } from '../lib/leaveGuard'
import { pzApi } from '../api'
import { buttonClass, problemsTone } from '../../../../core/ui/ds'

export default function OverviewPanel({ profile }: { profile: ServerProfile }) {
  const { serverStatuses, players, problems, clearProblems, openServer, modUpdates, setModUpdates, settings, setActiveView } = useAppStore()
  const status = serverStatuses[profile.id] || 'stopped'
  const online = players[profile.id] || []
  const serverProblems = problems[profile.id] || []
  const updatedMods = modUpdates[profile.id] || []
  const [issues, setIssues] = useState<ServerPreflightIssue[]>([])
  const [net, setNet] = useState<{ publicIp: string | null; lanIps: string[] } | null>(null)
  const [world, setWorld] = useState<{ exists: boolean; sizeMb?: number; path?: string } | null>(null)
  const [wipeOpen, setWipeOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [restarting, setRestarting] = useState(false)
  const [serverUpdate, setServerUpdate] = useState<ServerUpdateInfo | null>(null)
  const checkUpdate = () => pzApi.steamcmd.checkUpdate(profile.serverInstallPath).then(setServerUpdate).catch(() => undefined)
  // hidden until asked for, like on the Settings tab (streams, screenshots)
  const [showAdminPw, setShowAdminPw] = useState(false)

  const say = (msg?: string) => { if (msg) { setNotice(msg); setTimeout(() => setNotice(''), 6000) } }

  useEffect(() => {
    if (status !== 'stopped') return
    pzApi.server.preflight(profile.id).then(setIssues).catch(() => setIssues([]))
  }, [profile.id, profile.updatedAt, status])

  useEffect(() => {
    pzApi.server.networkInfo().then(setNet).catch(() => setNet({ publicIp: null, lanIps: [] }))
  }, [profile.id])
  // again after every start and stop: a rollback or update in between can change the game version
  useEffect(() => { void checkUpdate() }, [profile.id, status])

  const loadWorld = () => {
    pzApi.world.getSize(getServerName(profile), dataPath(profile)).then(r => {
      setWorld(r.success ? { exists: !!r.exists, sizeMb: r.sizeMb, path: r.path } : null)
    })
  }
  useEffect(loadWorld, [profile.id, status])

  const restart = async () => {
    setRestarting(true)
    try { await pzApi.server.restart(profile.id) } finally { setRestarting(false) }
  }

  const fix = async (issue: ServerPreflightIssue) => {
    say(await applyFix(issue, profile))
    pzApi.server.preflight(profile.id).then(setIssues).catch(() => undefined)
  }

  const wipe = async () => {
    setWipeOpen(false)
    const r = await pzApi.world.wipe(getServerName(profile), dataPath(profile))
    say(r.success ? 'World wiped. The next start makes a brand new map.' : r.message)
    loadWorld()
  }

  // "42.21 fall-back" next to the status, for anything but the normal version
  const shownVersion = serverUpdate?.installedVersion?.replace(/^(\d+\.\d+)\.0$/, '$1')
  const versionBadge = !serverUpdate?.installed ? ''
    : serverUpdate.branch === 'public' ? shownVersion || ''
    // "42.21 fall-back" already says the version
    : shownVersion && !serverUpdate.branchLabel.startsWith(shownVersion) ? `${shownVersion} · ${serverUpdate.branchLabel}` : serverUpdate.branchLabel

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-4xl space-y-4">
        {/* Status + main button */}
        <div className={`bg-hub-card border rounded-xl p-6 flex items-center gap-5 ${status === 'running' ? 'border-hub-success/40' : 'border-hub-border'}`}>
          <div className={`w-14 h-14 rounded-2xl flex items-center justify-center flex-shrink-0 ${
            status === 'running' ? 'bg-hub-accent/20' : status === 'stopped' ? 'bg-hub-border' : 'bg-hub-warn/15'
          }`}>
            {status === 'running' ? <Wifi size={26} className="text-hub-accent" /> :
              status === 'stopped' ? <Wifi size={26} className="text-hub-muted" /> :
              <Loader size={26} className="text-hub-warn animate-spin" />}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-semibold text-hub-text flex items-center gap-2 flex-wrap">
              {status === 'running' ? 'Online, friends can join' :
                status === 'starting' ? 'Starting up...' :
                status === 'stopping' ? 'Saving and shutting down...' : 'Offline'}
              {versionBadge && (
                <span className={`text-[11px] font-medium rounded px-1.5 py-0.5 ${serverUpdate?.branch !== 'public' ? 'text-hub-info bg-hub-info/10' : 'text-hub-subtext bg-hub-border'}`} title={`Game server build ${serverUpdate?.installed}, Steam branch ${serverUpdate?.branch}`}>
                  Game {versionBadge}
                </span>
              )}
            </h2>
            <p className="text-sm text-hub-subtext">
              {status === 'running' ? `${online.length} player${online.length !== 1 ? 's' : ''} online` :
                status === 'starting' ? 'Loading the world and mods. The first start can take several minutes, especially with big mods.' :
                status === 'stopping' ? 'Hang tight, the world is being saved.' : 'Hit Start when you\'re ready to play.'}
            </p>
          </div>
          {status === 'running' && (
            <button onClick={restart} disabled={restarting} className={buttonClass('secondary', 'md')} title="Restart (applies mod and setting changes)">
              <RotateCcw size={14} /> {restarting ? 'Restarting...' : 'Restart'}
            </button>
          )}
          <StartButton profile={profile} big />
        </div>

        {notice && (
          <p className={`text-sm rounded-lg px-3 py-2 border ${notice.startsWith("Didn't work") ? 'text-hub-warn bg-hub-warn/10 border-hub-warn/30' : 'text-hub-accent bg-hub-accent/10 border-hub-accent/30'}`}>{notice}</p>
        )}

        {/* Mods updated on the Workshop while running */}
        {updatedMods.length > 0 && status === 'running' && (
          <Banner icon={<Package size={14} />} tone="yellow" onClose={() => setModUpdates(profile.id, [])}>
            <p className="flex-1">
              {updatedMods.length === 1 ? `"${updatedMods[0]}" was updated` : `${updatedMods.length} mods were updated`} on the Workshop.
              Players with the new version can't join until the server restarts.
              {profile.restartOnModUpdate !== false && ' It will restart by itself in a few minutes (players get a warning in chat).'}
            </p>
            {profile.restartOnModUpdate === false && (
              <button onClick={async () => { await pzApi.server.restartWithWarning(profile.id, 2); setModUpdates(profile.id, []) }} className={buttonClass('secondary', 'sm')}>
                Restart in 2 min
              </button>
            )}
          </Banner>
        )}

        {serverUpdate?.updateAvailable && serverUpdate.steamManaged && status !== 'stopped' && (
          <Banner icon={<Download size={14} />} tone="yellow">
            <p className="flex-1">
              The game got an update. Friends on the new version can't join this server until it's updated.
              Stop the server and let Steam update "Project Zomboid Dedicated Server". The world gets backed up before the new version first runs it.
            </p>
          </Banner>
        )}
        <GameUpdateCard profile={profile} update={serverUpdate} onUpdated={() => { void checkUpdate() }} />

        {/* Things that went wrong while running */}
        {serverProblems.length > 0 && (
          <div className="bg-hub-card border rounded-xl p-4 border-hub-danger/40 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-hub-danger flex items-center gap-2"><AlertTriangle size={14} /> The server ran into problems</h3>
              <button onClick={() => clearProblems(profile.id)} className="text-hub-muted hover:text-hub-text" title="Dismiss"><X size={14} /></button>
            </div>
            {serverProblems.map((p, i) => (
              <div key={i} className="text-sm flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-hub-text">{p.hint}</p>
                  <p className="text-xs text-hub-muted font-mono truncate" title={p.line}>{p.line}</p>
                </div>
                {p.fix === 'open-mods' && (
                  <button onClick={() => openServer(profile.id, 'mods')} className={`${buttonClass('secondary', 'sm')} flex-shrink-0`}><Package size={12} /> Open the Mods tab</button>
                )}
              </div>
            ))}
            <button onClick={() => openServer(profile.id, 'console')} className="text-xs text-hub-accent hover:underline">See the full log</button>
          </div>
        )}

        {/* Pre-start check results */}
        {status === 'stopped' && issues.length > 0 && (
          <div className={`border rounded-xl p-4 space-y-2 ${problemsTone(issues.map(x => x.level)) === 'danger' ? 'bg-hub-danger/5 border-hub-danger/40' : 'bg-hub-warn/5 border-hub-warn/40'}`}>
            <h3 className={`text-sm font-semibold flex items-center gap-2 ${problemsTone(issues.map(x => x.level)) === 'danger' ? 'text-hub-danger' : 'text-hub-warn'}`}>
              {problemsTone(issues.map(x => x.level)) === 'danger' ? <XCircle size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />} Before you start
            </h3>
            {issues.map((issue, i) => (
              <div key={i} className="flex items-start gap-3" data-level={issue.level}>
                {issue.level === 'error'
                  ? <XCircle size={14} className="flex-shrink-0 mt-0.5 text-hub-danger" aria-label="Stops the start" />
                  : <AlertTriangle size={14} className="flex-shrink-0 mt-0.5 text-hub-warn" aria-label="Warning" />}
                <p className={`text-sm flex-1 ${issue.level === 'error' ? 'text-hub-text' : 'text-hub-subtext'}`}>{issue.message}</p>
                {issue.fix && <button onClick={() => fix(issue)} className={`${buttonClass('secondary', 'sm')} flex-shrink-0`}>Fix</button>}
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <InviteCard profile={profile} net={net} playitOn={!!settings?.playitEnabled} running={status === 'running'} branch={serverUpdate?.branch} gameVersion={serverUpdate?.installedVersion} />

          <div className="space-y-4">
            <PlayersCard profile={profile} online={online} running={status === 'running'} say={say} />

            {/* Admin login */}
            <div className="bg-hub-card border border-hub-border rounded-xl p-5">
              <h3 className="text-base font-semibold text-hub-text mb-2 flex items-center gap-2"><Shield size={14} /> Be the admin in-game</h3>
              <p className="text-xs text-hub-subtext mb-3">Join with this username and password to get admin powers (spawn items, teleport, kick players and so on).</p>
              <div className="grid grid-cols-2 gap-2">
                <CopyField label="Username" value="admin" />
                <CopyField label="Password" value={profile.adminPassword || 'admin'} hidden={!showAdminPw} onToggleHidden={() => setShowAdminPw(s => !s)} />
              </div>
            </div>

            <div className="bg-hub-card border border-hub-border rounded-xl p-5 grid grid-cols-3 gap-3 text-center">
              <Fact icon={<Package size={14} />} label="Mods" value={String(profile.mods.length)} onClick={() => openServer(profile.id, 'mods')} />
              <Fact icon={<MemoryStick size={14} />} label="Memory" value={`${Math.round(profile.memory / 1024)} GB`} onClick={() => openServer(profile.id, 'settings')} />
              <Fact icon={<Globe size={14} />} label="World" value={world?.exists ? `${world.sizeMb} MB` : 'New'} />
            </div>
          </div>
        </div>

        <WorldCard profile={profile} world={world} stopped={status === 'stopped'} onWipe={() => setWipeOpen(true)} say={say} />
      </div>

      <ConfirmDialog
        isOpen={wipeOpen}
        title="Wipe this world?"
        message="Everything built, looted and explored is gone and players start over as new characters. Settings and mods stay. A backup is made first, just in case."
        confirmLabel="Wipe it"
        danger
        onConfirm={async () => {
          // the dialog promises a backup first: no backup, no wipe (unless there's no world to back up)
          const backup = await pzApi.server.backupNow(profile.id)
          if (!backup.success && !backup.noWorld) {
            setWipeOpen(false)
            say(`Nothing was wiped, because the backup before wiping didn't work: ${backup.message}`)
            return
          }
          await wipe()
        }}
        onCancel={() => setWipeOpen(false)}
      />
    </div>
  )
}

function Banner({ icon, tone, children, onClose }: { icon: React.ReactNode; tone: 'yellow' | 'red'; children: React.ReactNode; onClose?: () => void }) {
  return (
    <div className={`flex items-center gap-3 text-sm rounded-lg px-4 py-3 border ${tone === 'yellow' ? 'bg-hub-warn/10 border-hub-warn/30' : 'bg-hub-danger/10 border-hub-danger/30'} text-hub-text`}>
      <span className={tone === 'yellow' ? 'text-hub-warn' : 'text-hub-danger'}>{icon}</span>
      {children}
      {onClose && <button type="button" aria-label="Close" onClick={onClose} className="text-hub-muted hover:text-hub-text"><X size={14} /></button>}
    </div>
  )
}

// ── Invite card ────────────────────────────────────────────────────────────────

function InviteCard({ profile, net, playitOn, running, branch, gameVersion }: {
  profile: ServerProfile
  net: { publicIp: string | null; lanIps: string[] } | null
  playitOn: boolean
  running: boolean
  // the Steam branch the server runs, players on another one can't join
  branch?: string
  gameVersion?: string
}) {
  const { setActiveView, settings, setSettings } = useAppStore()
  // for streams and screenshots, remembered across servers and restarts
  const hideAddress = !!settings?.hidePublicIp
  const toggleAddress = async () => setSettings(await pzApi.settings.set({ hidePublicIp: !hideAddress }))
  const [helpOpen, setHelpOpen] = useState(false)
  const [playit, setPlayit] = useState<PlayitState | null>(null)
  const [pasted, setPasted] = useState(profile.playitAddress || '')
  const [copied, setCopied] = useState(false)
  const [upnp, setUpnp] = useState<UpnpReport | null>(null)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    if (!playitOn || !PLAYIT_INTEGRATION) return
    const load = () => pzApi.playit.state().then(setPlayit).catch(() => undefined)
    load()
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [playitOn])

  // the playit tunnel pointing at this server's port, or what the user pasted in
  const tunnel = playit?.tunnels.find(t => !t.disabled && new RegExp(`:${profile.port}$`).test(t.destination.trim()))
  const playitAddress = tunnel?.address || profile.playitAddress || ''
  const [host, tunnelPort] = splitAddress(playitAddress)
  const usePlayit = playitOn && !!playitAddress

  const address = usePlayit ? host : net?.publicIp || ''
  const port = usePlayit ? (tunnelPort || String(profile.port)) : String(profile.port)

  const copyInvite = () => {
    navigator.clipboard.writeText(inviteMessage(profile, address || 'YOUR-ADDRESS', port, { branch, version: gameVersion }))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const runCheck = async () => {
    setChecking(true)
    try { setUpnp(await pzApi.network.checkUpnp(profile.port, net?.publicIp || null)) } finally { setChecking(false) }
  }

  return (
    <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-base font-semibold text-hub-text flex items-center gap-2"><Users size={14} /> Invite your friends</h3>
        <p className="text-xs text-hub-subtext mt-1">
          In Project Zomboid they click <b>Join</b>, then <b>Add server</b>, and type in:
        </p>
      </div>

      {usePlayit && (
        <p className="text-xs text-hub-accent flex items-center gap-1.5"><Zap size={12} /> Using your playit.gg address{PLAYIT_INTEGRATION ? ', no router setup needed' : ' (keep playit running while you play)'}.</p>
      )}

      <div className="space-y-2">
        <CopyField
          label={usePlayit ? 'Address (playit.gg)' : 'Address (friends outside your house)'}
          icon={<Globe size={12} />}
          value={net === null && !usePlayit ? 'Looking up...' : address || 'Couldn\'t find it, google "what is my ip"'}
          copyable={!!address}
          hidden={hideAddress && !!address}
          onToggleHidden={address ? toggleAddress : undefined}
        />
        <div className="grid grid-cols-2 gap-2">
          <CopyField label="Port" value={port} />
          <CopyField label="Password" icon={<Lock size={12} />} value={profile.serverPassword || '(none)'} copyable={!!profile.serverPassword} />
        </div>
        {!usePlayit && net && net.lanIps.length > 0 && (
          <CopyField label="Address (people on the same Wi-Fi as you)" icon={<HomeIcon size={12} />} value={net.lanIps[0]} />
        )}
      </div>

      <button onClick={copyInvite} disabled={!address} className={`${buttonClass('primary', 'md')} w-full`}>
        {copied ? <CheckCircle size={14} /> : <MessageSquare size={14} />} {copied ? 'Copied! Paste it in your group chat' : 'Copy invite message'}
      </button>

      {/* playit on, but we couldn't find a tunnel for this port */}
      {playitOn && !tunnel && (
        <div className="text-xs bg-hub-mantle rounded-lg p-3 space-y-2">
          {PLAYIT_INTEGRATION && playit && playit.phase !== 'running' ? (
            <p className="text-hub-warn">playit isn't ready ({playit.phase.replace(/_/g, ' ')}). <button onClick={() => setActiveView('appsettings')} className="underline">Finish setting it up</button></p>
          ) : (
            <p className="text-hub-subtext">
              {PLAYIT_INTEGRATION ? `No playit tunnel for port ${profile.port} yet. ` : 'Paste the address playit gives your tunnel for '}
              {PLAYIT_INTEGRATION ? <><button onClick={() => pzApi.playit.openDashboard()} className="text-hub-accent underline">Make one on playit.gg</button> (UDP, local port {profile.port}), or paste your playit address here:</> : <>port {profile.port} (<button onClick={() => pzApi.playit.openDashboard()} className="text-hub-accent underline">open my playit tunnels</button>):</>}
            </p>
          )}
          <div className="flex gap-2">
            <input aria-label="playit address" value={pasted} onChange={e => setPasted(e.target.value)} placeholder="something.gl.joinmc.link:12345" className="input text-xs py-1.5 font-mono" />
            <button onClick={() => patchProfile(profile.id, () => ({ playitAddress: pasted.trim() }))} className={`${buttonClass('secondary', 'sm')} flex-shrink-0`}>Save</button>
          </div>
        </div>
      )}

      {!usePlayit && (
        <div>
          <button onClick={() => setHelpOpen(o => !o)} className="text-xs text-hub-accent hover:underline flex items-center gap-1">
            {helpOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Friends can't connect?
          </button>
          {helpOpen && (
            <div className="mt-2 text-xs text-hub-subtext space-y-2 bg-hub-mantle rounded-lg p-3">
              <p>
                <b className="text-hub-text">Easiest fix: playit.gg.</b> A free service that gives you an address that works from anywhere, no router setup.{' '}
                <button onClick={() => setActiveView('appsettings')} className="text-hub-accent underline">Set it up in App settings</button>.
              </p>
              <div className="flex items-center gap-2">
                <button onClick={runCheck} disabled={checking} className={buttonClass('secondary', 'sm')}>
                  {checking ? <Loader size={12} className="animate-spin" /> : <Radar size={12} />} Check my router
                </button>
                {!running && <span className="text-hub-muted">(works best while the server is running)</span>}
              </div>
              {upnp && <p className={upnp.portOpen ? 'text-hub-accent' : 'text-hub-warn'}>{upnp.summary}</p>}
              <p><b className="text-hub-text">Doing it by hand:</b> log into your router (usually <code>192.168.1.1</code> or <code>192.168.0.1</code>, the login is often on a sticker), find "Port Forwarding", and forward <b>UDP {profile.port} and {profile.udpPort}</b> to <b>{net?.lanIps[0] || 'this PC'}</b>.</p>
              <p><b className="text-hub-text">Same version:</b> everyone needs the same game version as the server. {branch && branch !== 'public'
                ? <>This server runs the "{branch}" version: {steamSwitchSteps(branch)}</>
                : 'Nobody should be on a beta branch in Steam.'}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Players with kick/ban/admin buttons ───────────────────────────────────────

type KnownPlayer = NonNullable<Awaited<ReturnType<typeof pzApi.server.knownPlayers>>['players']>[number]

function PlayersCard({ profile, online, running, say }: { profile: ServerProfile; online: string[]; running: boolean; say: (m?: string) => void }) {
  const [confirm, setConfirm] = useState<{ action: 'kick' | 'ban' | 'unban' | 'admin'; name: string } | null>(null)
  // everyone with an account, from the game's database
  const [known, setKnown] = useState<KnownPlayer[]>([])
  const [showAll, setShowAll] = useState(false)
  const loadKnown = () => pzApi.server.knownPlayers(profile.id).then(r => setKnown(r.players || [])).catch(() => undefined)
  useEffect(() => { void loadKnown() }, [profile.id, running, online.length])
  const bannedCount = known.filter(p => p.banned).length

  const act = async () => {
    if (!confirm) return
    const { action, name } = confirm
    setConfirm(null)
    const r = await pzApi.server.playerAction(profile.id, action, name)
    // what the server answered, a "doesn't exist" too
    say(r.success ? r.message : `Didn't work: ${r.message}`)
    // the game writes its database a moment later
    setTimeout(() => void loadKnown(), 1500)
  }

  return (
    <div className="bg-hub-card border border-hub-border rounded-xl p-5">
      <h3 className="text-base font-semibold text-hub-text mb-3 flex items-center gap-2"><Users size={14} /> Players online</h3>
      {!running ? (
        <p className="text-sm text-hub-muted">Start the server to see who's on.</p>
      ) : online.length === 0 ? (
        <p className="text-sm text-hub-muted">Nobody yet.</p>
      ) : (
        <div className="space-y-1.5">
          {online.map(name => (
            <div key={name} className="flex items-center gap-2 bg-hub-mantle border border-hub-border rounded-md px-3 py-1.5">
              <span className="text-sm text-hub-text flex-1 truncate">{name}</span>
              <button onClick={() => setConfirm({ action: 'admin', name })} className="text-hub-muted hover:text-hub-warn" title="Make admin"><Crown size={13} /></button>
              <button onClick={() => setConfirm({ action: 'kick', name })} className="text-hub-muted hover:text-hub-text" title="Kick"><UserX size={13} /></button>
              <button onClick={() => setConfirm({ action: 'ban', name })} className="text-hub-muted hover:text-hub-danger" title="Ban"><Ban size={13} /></button>
            </div>
          ))}
        </div>
      )}

      {known.length > 0 && (
        <div className="mt-3 pt-3 border-t border-hub-border">
          <button onClick={() => setShowAll(s => !s)} className="text-xs text-hub-subtext hover:text-hub-text flex items-center gap-1">
            {showAll ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            Everyone who's played ({known.length}){bannedCount > 0 && <span className="text-hub-danger ml-1">· {bannedCount} banned</span>}
          </button>
          {showAll && (
            <div className="mt-2 space-y-1 max-h-64 overflow-y-auto">
              {known.map(p => (
                <div key={p.username} className="flex items-center gap-2 text-sm px-1">
                  <span className={`flex-1 truncate ${p.banned ? 'text-hub-muted line-through' : 'text-hub-text'}`} title={p.banReason || undefined}>{p.username}</span>
                  {p.role && <span className="text-[10px] uppercase tracking-wide text-hub-warn">{p.role}</span>}
                  {p.lastSeen && <span className="text-xs text-hub-muted">{new Date(p.lastSeen).toLocaleDateString()}</span>}
                  {p.banned ? (
                    <button onClick={() => setConfirm({ action: 'unban', name: p.username })} disabled={!running} className={buttonClass('ghost', 'sm')} title={running ? '' : 'Start the server first'}>Unban</button>
                  ) : (
                    <button onClick={() => setConfirm({ action: 'ban', name: p.username })} disabled={!running} className="text-hub-muted hover:text-hub-danger disabled:opacity-40" title={running ? 'Ban' : 'Start the server first'}><Ban size={13} /></button>
                  )}
                </div>
              ))}
              {!running && <p className="text-xs text-hub-muted px-1 pt-1">Start the server to ban or unban someone.</p>}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={!!confirm}
        title={confirm ? { kick: `Kick ${confirm.name}?`, ban: `Ban ${confirm.name}?`, unban: `Unban ${confirm.name}?`, admin: `Make ${confirm.name} an admin?` }[confirm.action] : ''}
        message={confirm ? {
          kick: 'They get thrown out but can join again.',
          ban: "They get thrown out and can't come back. You can unban them later under \"Everyone who's played\".",
          unban: 'They can join the server again.',
          admin: 'Admins can spawn items, teleport, kick and ban people. Only do this for people you trust.',
        }[confirm.action] : ''}
        confirmLabel={confirm ? { kick: 'Kick', ban: 'Ban', unban: 'Unban', admin: 'Make admin' }[confirm.action] : ''}
        danger={confirm?.action === 'ban'}
        onConfirm={act}
        onCancel={() => setConfirm(null)}
      />
    </div>
  )
}

// ── World + backups ──────────────────────────────────────────────────────────

function WorldCard({ profile, world, stopped, onWipe, say }: {
  profile: ServerProfile
  world: { exists: boolean; sizeMb?: number; path?: string } | null
  stopped: boolean
  onWipe: () => void
  say: (m?: string) => void
}) {
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof pzApi.backups.summary>> | null>(null)
  const [dialog, setDialog] = useState<null | 'pick' | 'list' | 'undo' | 'job'>(null)
  const [undoOpen, setUndoOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  // a rollback still going (or just done) from before this page was opened: back on screen
  const { own, finishedRollback } = useBusyFor(profile)
  const rollbackJob = own?.kind === 'rollback' ? own : finishedRollback
  useEffect(() => { if (rollbackJob && !dialog) setDialog('job') }, [rollbackJob?.id])

  const load = () => pzApi.backups.summary(profile.id).then(setSummary).catch(() => setSummary(null))
  useEffect(() => { void load() }, [profile.id, stopped, profile.updatedAt])
  useEffect(() => pzApi.backups.onChanged(id => { if (id === profile.id) void load() }), [profile.id])

  const backupNow = async () => {
    setBusy(true)
    const r = await pzApi.server.backupNow(profile.id)
    setBusy(false)
    say(r.message)
    void load()
  }

  const every = profile.backupEveryMinutes ?? 30
  const count = summary?.count || 0
  const lr = summary?.lastRollback

  return (
    <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1 min-w-48">
          <h3 className="text-sm font-semibold text-hub-text">World & backups</h3>
          <p className="text-xs text-hub-subtext">
            {world?.exists ? 'Your saved world. ' : 'No world yet, one gets made the first time you start. '}
            {profile.backupsEnabled !== false
              ? `Backed up when the server starts${every ? ` and ${everyMinutes(every)} while people play` : ''}.`
              : 'Automatic backups are off.'}
            {count > 0 && ` ${count} backup${count === 1 ? '' : 's'}${summary?.usageBytes ? `, ${formatBytes(summary.usageBytes)} on disk` : ''}.`}
          </p>
        </div>
        <button onClick={() => setDialog('pick')} disabled={count === 0} className={buttonClass('primary', 'sm')} title={count === 0 ? 'No backups yet' : 'Go back to an earlier backup'}>
          <History size={12} /> Roll back
        </button>
        <button onClick={backupNow} disabled={busy || !world?.exists} className={buttonClass('secondary', 'sm')}>
          {busy ? <Loader size={12} className="animate-spin" /> : <Archive size={12} />} Back up now
        </button>
        <button onClick={() => setDialog('list')} disabled={count === 0} className={buttonClass('secondary', 'sm')}>All backups ({count})</button>
        {world?.path && <button onClick={() => pzApi.shell.openPath(world.path!)} className={buttonClass('secondary', 'sm')}><FolderOpen size={12} /> Open folder</button>}
        <button onClick={onWipe} disabled={!world?.exists || !stopped} className={`${buttonClass('secondary', 'sm')} text-hub-danger`}><Trash2 size={12} /> Wipe world</button>
      </div>

      {lr && (
        <div className="flex items-center gap-3 text-sm bg-hub-info/10 border border-hub-info/30 rounded-lg px-3 py-2">
          <RotateCcw size={14} className="text-hub-info flex-shrink-0" />
          <p className="flex-1 text-hub-text">
            You went back to an earlier backup {new Date(lr.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.
            {lr.branchAfter && lr.branchBefore && lr.branchAfter !== lr.branchBefore && <span className="text-hub-subtext"> The game version changed with it.</span>}
          </p>
          <button onClick={() => setUndoOpen(true)} className={`${buttonClass('secondary', 'sm')} flex-shrink-0`}>Undo</button>
        </div>
      )}

      {dialog && (
        <RollbackDialog
          profile={profile}
          startWith={dialog === 'list' ? 'list' : undefined}
          undo={dialog === 'undo'}
          job={dialog === 'job' ? rollbackJob : undefined}
          onClose={() => { setDialog(null); void load() }}
        />
      )}

      <ConfirmDialog
        isOpen={undoOpen}
        title="Undo going back?"
        message={`The world goes back to how it was right before you rolled back, with its mods and settings${lr?.branchAfter && lr.branchBefore !== lr.branchAfter ? ', and the game server switches back to its old version' : ''}. ${stopped ? '' : 'The server stops first (players get a 1 minute warning).'}`}
        confirmLabel="Undo"
        onConfirm={() => { setUndoOpen(false); setDialog('undo') }}
        onCancel={() => setUndoOpen(false)}
      />
    </div>
  )
}

// hidden: shows dots instead (it still copies), with an eye button to flip it
function CopyField({ label, value, icon, copyable = true, hidden, onToggleHidden }: {
  label: string; value: string; icon?: React.ReactNode; copyable?: boolean
  hidden?: boolean; onToggleHidden?: () => void
}) {
  const [copied, setCopied] = useState(false)
  return (
    <div>
      <div className="text-[11px] text-hub-muted mb-0.5 flex items-center gap-1">{icon}{label}</div>
      <div className="flex items-center gap-2 bg-hub-mantle border border-hub-border rounded-md px-3 py-1.5">
        <span className={`text-sm text-hub-text font-mono flex-1 truncate ${hidden ? 'select-none' : 'select-text'}`}>{hidden ? '••••••••' : value}</span>
        {onToggleHidden && (
          <button onClick={onToggleHidden} className="text-hub-muted hover:text-hub-text flex-shrink-0" title={hidden ? 'Show' : 'Hide'}>
            {hidden ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
        )}
        {copyable && (
          <button
            onClick={() => { navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
            className="text-hub-muted hover:text-hub-text flex-shrink-0" title="Copy"
          >
            {copied ? <CheckCircle size={13} className="text-hub-accent" /> : <Copy size={13} />}
          </button>
        )}
      </div>
    </div>
  )
}

function Fact({ icon, label, value, onClick }: { icon: React.ReactNode; label: string; value: string; onClick?: () => void }) {
  return (
    <button onClick={onClick} disabled={!onClick} className="rounded-md py-1 hover:bg-hub-mantle transition-colors disabled:hover:bg-transparent">
      <div className="text-hub-muted flex items-center justify-center gap-1 text-xs">{icon}{label}</div>
      <div className="text-base font-semibold text-hub-text">{value}</div>
    </button>
  )
}
