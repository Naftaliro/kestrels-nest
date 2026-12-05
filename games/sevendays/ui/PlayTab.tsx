// 7 Days to Die's Play tab: start the game through Steam, and the servers friends shared with a
// code: the address to type in Connect to IP, the password copied for you, the mods each one
// needs (ticked off when your game has them), and how to start without the anti-cheat when the
// server runs without it.

import { useCallback, useEffect, useState } from 'react'
import { Play, Download, Copy, Users, Link2, Package, ShieldOff, CheckCircle2, Circle, ExternalLink } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, toast } from '../../../core/ui/ds'
import { call, copyText, hub, HELP } from './api'
import { NO_EAC_STEPS } from './logic'

interface FriendMod { id?: string; name: string; version?: string; author?: string; website?: string }
interface Friend { title: string; address: string; port?: number; hasPassword: boolean; addedAt: string; eacOff?: boolean; mods: FriendMod[]; gameVersion?: string }
interface PlayInfo { installed: boolean; proton: boolean; appId: number; friends: Friend[]; clientModsDir: string | null; myMods: string[] }

export default function PlayTab({ nav }: GameTabProps) {
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const load = useCallback(() => call<PlayInfo>('play:info').then(r => r.success && setInfo(r)), [])
  useEffect(() => { void load() }, [load])
  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const play = async () => {
    const ok = await hub().steam.open(info.installed ? 'run' : 'install', info.appId)
    toast(ok ? { tone: 'success', title: info.installed ? 'Starting 7 Days to Die through Steam' : 'Opening 7 Days to Die in Steam' } : { tone: 'danger', title: "Steam didn't open" })
  }
  const copyPw = async (f: Friend) => {
    const r = await call<{ key: string }>('play:copyFriendPassword', f.address, f.port)
    const c = r.success ? await hub().secrets.copy('sevendays', r.key) : r
    toast(c?.success ? { tone: 'success', title: 'Password copied' } : { tone: 'danger', title: "It wasn't copied", body: c?.message })
  }
  const have = new Set(info.myMods.map(m => m.toLowerCase()))
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Play size={20} />} title="Play 7 Days to Die" subtitle={info.installed ? (info.proton ? 'Runs through Steam (Proton).' : 'Starts through Steam.') : "7 Days to Die isn't installed on this computer yet."} />
          <Button variant="primary" size="lg" icon={info.installed ? <Play size={18} /> : <Download size={18} />} spotlight={SPOTLIGHT.play} onClick={play}>{info.installed ? 'Play' : 'Get it on Steam'}</Button>
          <p className={HELP}>To join a server: Join a Game, then Connect to IP, and type the address and port.</p>
          <Details label="Starting without the anti-cheat (for servers with mods that need it)">
            <ol className="text-sm text-hub-subtext list-decimal pl-5 space-y-1">{NO_EAC_STEPS.map(t => <li key={t}>{t}</li>)}</ol>
          </Details>
        </Card>
        <Card>
          <CardHeader icon={<Users size={18} />} title="Friends' servers" subtitle="From share codes you used. Codes never hold anyone's admin password."
            actions={nav.openJoin ? <Button icon={<Link2 size={16} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>Use a code</Button> : undefined} />
          {info.friends.length === 0
            ? <EmptyState compact icon={<Users size={22} />} title="None yet" body="When a friend sends you a share code, use it here: their server shows up with its address and the mods you need." />
            : (
              <ul className="divide-y divide-hub-border">
                {info.friends.map(f => {
                  const addr = `${f.address}${f.port ? `:${f.port}` : ''}`
                  const missing = f.mods.filter(m => !have.has((m.id || m.name).toLowerCase()))
                  return (
                    <li key={addr} className="py-3 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap text-sm">
                        <span className="flex-1 text-hub-text">{f.title} <span className="font-mono text-hub-subtext">{f.address}</span>{f.port ? <span className="text-hub-subtext"> port {f.port}</span> : null}</span>
                        {f.eacOff && <Badge tone="warn"><ShieldOff size={12} aria-hidden /> Without anti-cheat</Badge>}
                        {f.mods.length > 0 && <Badge tone={missing.length ? 'warn' : 'success'}><Package size={12} aria-hidden /> {missing.length ? `${missing.length} mod${missing.length === 1 ? '' : 's'} to install` : 'Mods ready'}</Badge>}
                        <Button size="sm" icon={<Copy size={14} />} onClick={async () => toast({ tone: (await copyText(f.address)) ? 'success' : 'danger', title: 'Address copied' })}>Copy address</Button>
                        {f.hasPassword && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => copyPw(f)}>Copy password</Button>}
                      </div>
                      {f.gameVersion && <p className="text-xs text-hub-subtext">Server game version {f.gameVersion}: yours has to be the same.</p>}
                      {f.mods.length > 0 && (
                        <Details label={`Mods you need (${f.mods.length})`}>
                          <ul className="space-y-1">
                            {f.mods.map(m => {
                              const ok = !missing.includes(m)
                              return (
                                <li key={m.name} className="flex items-center gap-2 text-sm">
                                  {ok ? <CheckCircle2 size={14} className="text-hub-success" aria-label="installed" /> : <Circle size={14} className="text-hub-muted" aria-label="not installed" />}
                                  <span className="text-hub-text">{m.name}</span>
                                  {m.version && <span className="text-hub-subtext">{m.version}</span>}
                                  {m.author && <span className="text-hub-subtext">by {m.author}</span>}
                                  {m.website && <button type="button" className="text-xs text-hub-accent hover:underline inline-flex items-center gap-1" onClick={() => hub().shell.openExternal(m.website)}><ExternalLink size={12} aria-hidden />Get it</button>}
                                </li>
                              )
                            })}
                          </ul>
                          <p className={HELP}>Download each one, then add it on the Mods tab under My game{info.clientModsDir ? ` (it goes to ${info.clientModsDir})` : ''}.</p>
                          <Button size="sm" className="mt-2" icon={<Package size={14} />} onClick={() => nav.openTab('mods')}>Open Mods</Button>
                        </Details>
                      )}
                      {f.eacOff && <p className="text-xs text-hub-subtext">This server runs without the anti-cheat: start the game with "Launch game without EAC" (see above).</p>}
                    </li>
                  )
                })}
              </ul>
            )}
        </Card>
      </div>
    </div>
  )
}
