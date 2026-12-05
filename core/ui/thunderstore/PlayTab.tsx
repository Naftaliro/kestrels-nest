// The Play tab of a Thunderstore client game: start it through Steam with the chosen mod
// profile (or without mods), share the lobby's mods, use a friend's code, and under Proton the
// one thing mods need there (our fix, or the launch option to paste yourself).

import { useEffect, useState, useCallback } from 'react'
import { Play, Link2, Copy, FolderSearch, Gamepad2, Terminal, Share2, Users, Download } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Button, Card, CardHeader, Details, ErrorPanel, toast } from '../ds'
import { FixCard } from '../components/OurFix'
import ProfileSwitcher from '../mods/ProfileSwitcher'
import { openOnSteam } from '../library/LibraryHome'
import { call, copyText, hub, HELP, type ProfileView } from './api'

interface PlayInfo {
  install: { gameDir: string; runtime: 'windows' | 'linux-native' | 'proton'; flavor: string } | null
  clientDir: string | null
  active: string | null
  launch: { args: string[]; launchOptionsRequired?: string; warnings: string[] } | null
  loaderInGame: boolean | null
  proton: { fix: 'no-prefix' | 'on' | 'off' | 'on-by-user'; manualSteps: string[] } | null
}

export default function ThunderstorePlayTab({ game, nav }: GameTabProps) {
  const gid = game.id
  const [profiles, setProfiles] = useState<ProfileView[]>([])
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const [fixesOn, setFixesOn] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    const s = await call<{ profiles: ProfileView[] }>(gid, 'mods:sets')
    if (s.success) setProfiles(s.profiles)
    const r = await call<PlayInfo>(gid, 'play:info')
    if (r.success) setInfo(r)
    const f = await hub().fixes.state(gid).catch(() => ({ on: [] }))
    setFixesOn(f.on || [])
  }, [gid])
  useEffect(() => { void load() }, [load])

  const play = async () => {
    setBusy(true); setErr(null)
    const r = await call(gid, 'play:launch')
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: `Starting ${game.name} through Steam` }); else setErr(r.message || "The game didn't start.")
  }
  const pickFolder = async () => {
    const dir = await hub().dialog.openFolder()
    if (!dir) return
    const r = await call(gid, 'play:setClientDir', dir)
    if (!r.success) toast({ tone: 'danger', title: `That isn't ${game.name}'s folder`, body: r.message })
    load()
  }

  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const prof = profiles.find(p => p.id === info.active)
  const protonFix = game.compatFixes?.find(f => f.id === 'proton-mod-loader')
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Gamepad2 size={20} />} title={`Play ${game.name}`}
            subtitle={info.install ? `Found ${game.name} on this computer${info.install.runtime === 'proton' ? ' (the Windows version, through Proton)' : ''}.` : `${game.name} wasn't found. If it's installed somewhere unusual, show where.`} />
          {prof ? <p className="text-sm text-hub-subtext">Play starts {game.name} with the mod profile <span className="text-hub-text font-medium">{prof.name}</span> ({prof.enabledMods} mod{prof.enabledMods === 1 ? '' : 's'} on).</p>
            : <p className="text-sm text-hub-subtext">Play starts the normal game, without mods. Pick a mod profile below to play with mods.</p>}
          {/* not found: getting the game comes first (like the other games' Play tabs), then
              showing where an unusual install is; a greyed-out Play leads nowhere */}
          <div className="flex gap-2 mt-4 flex-wrap">
            {info.install
              ? <Button variant="primary" size="lg" icon={<Play size={18} />} spotlight={SPOTLIGHT.play} loading={busy} onClick={play}>Play</Button>
              : <Button variant="primary" size="lg" icon={<Download size={18} />} spotlight={SPOTLIGHT.play} onClick={() => openOnSteam(game)}>Get it on Steam</Button>}
            {!info.install && <Button size="lg" icon={<FolderSearch size={18} />} onClick={pickFolder}>Show where {game.name} is</Button>}
            <Button size="lg" variant="ghost" icon={<Link2 size={18} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>I have a code</Button>
          </div>
          {err && <div className="mt-3"><ErrorPanel compact title="The game didn't start" body={err} /></div>}
          {info.install && <Details label="Wrong folder?"><p className="text-sm text-hub-subtext break-all">{info.install.gameDir}</p><Button size="sm" className="mt-2" icon={<FolderSearch size={14} />} onClick={pickFolder}>Pick another folder</Button></Details>}
        </Card>

        <Card>
          <CardHeader icon={<Users size={18} />} title="Playing together" subtitle="Everyone in a lobby needs the same mods, or people get kicked or the game acts strange." />
          <ul className="text-sm text-hub-text space-y-1 list-disc pl-5">
            <li><span className="font-medium">Hosting?</span> Press Share at the top and send the code: friends get exactly your mods, at the same versions.</li>
            <li><span className="font-medium">Joining?</span> Press "I have a code" and paste the host's code. It becomes the profile Play uses.</li>
            <li>Then start the game here and join through the game's own lobby list or Steam invite, as usual.</li>
          </ul>
          <p className={HELP}><Share2 size={12} className="inline" aria-hidden /> After updating or adding mods, send a new code.</p>
        </Card>

        <ProfileSwitcher gameId={gid} gameName={game.name} onChange={load} onEdit={() => nav.openTab('mods')}
          subtitle={`What Play starts ${game.name} with. Each profile keeps its own mods and settings; switching never deletes anything.`} />

        {info.proton && protonFix && (
          <Card tone={info.proton.fix === 'off' || info.proton.fix === 'no-prefix' ? 'warn' : 'neutral'}>
            <CardHeader icon={<Terminal size={18} />} title="Mods under Proton"
              subtitle={info.proton.fix === 'on' ? 'Our fix is on: mods load.' : info.proton.fix === 'on-by-user' ? 'This PC is already set up for mods under Proton.' : "Mods don't normally load under Proton. Turn on our fix, or do it yourself in Steam."} />
            <FixCard gameId={gid} fix={protonFix} on={fixesOn.includes(protonFix.id)} onChange={on => { setFixesOn(on); void load() }} />
            <Details label="Do it yourself instead">
              <ol className="text-sm text-hub-subtext list-decimal pl-5 space-y-1">{info.proton.manualSteps.map(s => <li key={s}>{s}</li>)}</ol>
              <Button size="sm" className="mt-2" icon={<Copy size={14} />} onClick={async () => toast({ tone: (await copyText('WINEDLLOVERRIDES="winhttp=n,b" %command%')) ? 'success' : 'danger', title: 'Launch option copied' })}>Copy the launch option</Button>
            </Details>
          </Card>
        )}
        {prof && info.launch?.launchOptionsRequired && (
          <Card tone="warn">
            <CardHeader icon={<Terminal size={18} />} title="One thing to set in Steam (once)" subtitle="Unless our fix above is on, Proton has to be told to load the mod loader." />
            <p className="text-sm text-hub-subtext">In Steam: right-click {game.name} &gt; Properties &gt; General &gt; Launch options, and paste:</p>
            <div className="flex items-center gap-2 mt-2">
              <code className="flex-1 bg-hub-base rounded-lg px-3 py-2 text-sm text-hub-text break-all">{info.launch.launchOptionsRequired}</code>
              <Button icon={<Copy size={16} />} onClick={async () => toast({ tone: (await copyText(info.launch!.launchOptionsRequired!)) ? 'success' : 'danger', title: 'Copied' })}>Copy</Button>
            </div>
            <p className={HELP}>The app never changes Steam's settings itself. With no mods picked, the game runs normally with or without this.</p>
          </Card>
        )}
        {info.launch && info.launch.warnings.length > 0 && <Card tone="warn"><ul className="text-sm text-hub-text space-y-1">{info.launch.warnings.map(w => <li key={w}>{w}</li>)}</ul></Card>}
      </div>
    </div>
  )
}
