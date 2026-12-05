// Valheim's Play tab: start the game through Steam with a mod profile (or without mods), join
// the server a friend's code was for, and on Linux the one launch option to paste into Steam.

import { useEffect, useState, useCallback } from 'react'
import { Play, Link2, Copy, FolderSearch, Gamepad2, KeyRound, Terminal, Download } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Button, Card, CardHeader, Details, ErrorPanel, toast } from '../../../core/ui/ds'
import { call, copyText, hub, HELP } from './api'
import type { ProfileView } from './types'
import ProfileSwitcher from '../../../core/ui/mods/ProfileSwitcher'
import { openOnSteam } from '../../../core/ui/library/LibraryHome'

interface PlayInfo {
  install: { gameDir: string; runtime: 'windows' | 'linux-native' | 'proton'; flavor: string } | null
  clientDir: string | null
  active: string | null
  launch: { args: string[]; launchOptionsRequired?: string; warnings: string[] } | null
  loaderInGame: boolean | null
  join: { address?: string; port?: number; password?: string; joinCode?: string; title?: string } | null
}

export default function PlayTab({ game, nav }: GameTabProps) {
  const [profiles, setProfiles] = useState<ProfileView[]>([])
  const [active, setActive] = useState<string | null>(null)
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    const s = await call<{ profiles: ProfileView[]; active: string | null }>('mods:sets')
    if (s.success) { setProfiles(s.profiles); setActive(s.active) }
    const r = await call<PlayInfo>('play:info', s.success ? s.active : undefined)
    if (r.success) setInfo(r)
  }, [])
  useEffect(() => { void load() }, [load])

  const play = async (join?: PlayInfo['join']) => {
    setBusy(true); setErr(null)
    const r = await call('play:launch', active, join?.address ? join : undefined)
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: 'Starting Valheim through Steam' }); else setErr(r.message || "The game didn't start.")
  }
  const pickFolder = async () => {
    const dir = await hub().dialog.openFolder()
    if (!dir) return
    const r = await call('play:setClientDir', dir)
    if (!r.success) toast({ tone: 'danger', title: "That isn't Valheim's folder", body: r.message })
    load()
  }

  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const prof = profiles.find(p => p.id === active)
  const join = info.join
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Gamepad2 size={20} />} title="Play Valheim"
            subtitle={info.install ? 'Found Valheim on this computer.' : "Valheim wasn't found. If it's installed somewhere unusual, show where."} />
          {prof ? <p className="text-sm text-hub-subtext">Play starts Valheim with the mod profile <span className="text-hub-text font-medium">{prof.name}</span>. Pick another below.</p>
            : <p className="text-sm text-hub-subtext">Play starts the normal game, without mods. Pick a mod profile below to play with mods.</p>}
          <div className="flex gap-2 mt-4 flex-wrap">
            {/* not found: getting the game comes first, then showing where an unusual install is */}
            {info.install
              ? <Button variant="primary" size="lg" icon={<Play size={18} />} spotlight={SPOTLIGHT.play} loading={busy} onClick={() => play()}>Play</Button>
              : <Button variant="primary" size="lg" icon={<Download size={18} />} spotlight={SPOTLIGHT.play} onClick={() => openOnSteam(game)}>Get it on Steam</Button>}
            {!info.install && <Button size="lg" icon={<FolderSearch size={18} />} onClick={pickFolder}>Show where Valheim is</Button>}
            {join?.address && <Button size="lg" icon={<Link2 size={18} />} onClick={() => play(join)}>Play and join {join.title || 'the server'}</Button>}
            <Button size="lg" variant="ghost" icon={<Link2 size={18} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>I have a code</Button>
          </div>
          {err && <div className="mt-3"><ErrorPanel compact title="The game didn't start" body={err} /></div>}
          {info.install && <Details label="Wrong folder?"><p className="text-sm text-hub-subtext break-all">{info.install.gameDir}</p><Button size="sm" className="mt-2" icon={<FolderSearch size={14} />} onClick={pickFolder}>Pick another folder</Button></Details>}
        </Card>

        <ProfileSwitcher gameId="valheim" gameName="Valheim" onChange={load} onEdit={() => nav.openTab('mods')}
          subtitle="What Play starts Valheim with. Each profile keeps its own mods and settings; switching never deletes anything." />

        {prof && info.launch?.launchOptionsRequired && (
          <Card tone="warn">
            <CardHeader icon={<Terminal size={18} />} title="One thing to set in Steam (once)"
              subtitle={info.install?.runtime === 'proton' ? 'You play the Windows version through Proton, which needs to be told to load the mod loader.' : 'On Linux, Steam has to start Valheim through the mod loader\'s script.'} />
            <p className="text-sm text-hub-subtext">In Steam: right-click Valheim &gt; Properties &gt; General &gt; Launch options, and paste:</p>
            <div className="flex items-center gap-2 mt-2">
              <code className="flex-1 bg-hub-base rounded-lg px-3 py-2 text-sm text-hub-text break-all">{info.launch.launchOptionsRequired}</code>
              <Button icon={<Copy size={16} />} onClick={async () => toast({ tone: (await copyText(info.launch!.launchOptionsRequired!)) ? 'success' : 'danger', title: 'Copied' })}>Copy</Button>
            </div>
            <p className={HELP}>The app never changes Steam's settings itself. With no mods picked, the game runs normally with or without this.</p>
          </Card>
        )}
        {info.launch && info.launch.warnings.length > 0 && <Card tone="warn"><ul className="text-sm text-hub-text space-y-1">{info.launch.warnings.map(w => <li key={w}>{w}</li>)}</ul></Card>}

        {join && (join.joinCode || join.address) && (
          <Card>
            <CardHeader icon={<KeyRound size={18} />} title={`Joining ${join.title || "your friend's server"}`} />
            {join.joinCode && <p className="text-sm text-hub-text">Join code <span className="font-mono text-lg tracking-widest">{join.joinCode}</span>: in Valheim, Join game &gt; Add server, type it. It changes when the server restarts; ask for the new one if it doesn't work.</p>}
            {join.address && <p className="text-sm text-hub-text">Address <span className="font-mono">{join.address}{join.port ? `:${join.port}` : ''}</span>{join.password ? ' (the password is filled in for you)' : ''}</p>}
          </Card>
        )}
      </div>
    </div>
  )
}
