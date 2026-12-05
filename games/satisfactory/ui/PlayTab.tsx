// Satisfactory's Play tab: start the game through Steam (the Epic version isn't supported), the
// game's own mods on this PC (read only), and the servers friends shared with a code: the
// address and port for Server Manager, the password copied for you, and which mods you still
// need (or need to turn off) to join. Installing those mods from here is planned.

import { useCallback, useEffect, useState } from 'react'
import { Play, Download, Copy, Users, Link2, Puzzle, ExternalLink, CheckCircle2, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, toast } from '../../../core/ui/ds'
import { call, copyText, hub, HELP } from './api'
import { matchLine, matchSummary } from './logic'
import type { ModMatch } from './types'

interface Friend { title: string; address: string; port?: number; hasPassword: boolean; addedAt: string; gameVersion?: string; match: ModMatch[] }
interface PlayInfo { installed: boolean; proton: boolean; appId: number; clientMods: Array<{ reference: string; version: string; name?: string }>; friends: Friend[] }

export default function PlayTab({ nav }: GameTabProps) {
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const load = useCallback(() => call<PlayInfo>('play:info').then(r => r.success && setInfo(r)), [])
  useEffect(() => { void load() }, [load])
  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const play = async () => {
    const ok = await hub().steam.open(info.installed ? 'run' : 'install', info.appId)
    toast(ok ? { tone: 'success', title: info.installed ? 'Starting Satisfactory through Steam' : 'Opening Satisfactory in Steam' } : { tone: 'danger', title: "Steam didn't open" })
  }
  const copyPw = async (f: Friend) => {
    const r = await call<{ key: string }>('play:copyFriendPassword', f.address, f.port)
    const c = r.success ? await hub().secrets.copy('satisfactory', r.key) : r
    toast(c?.success ? { tone: 'success', title: 'Password copied' } : { tone: 'danger', title: "It wasn't copied", body: c?.message })
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Play size={20} />} title="Play Satisfactory" subtitle={info.installed ? (info.proton ? 'Runs through Steam (Proton).' : 'Starts through Steam.') : "Satisfactory (Steam) isn't installed on this computer yet."} />
          <Button variant="primary" size="lg" icon={info.installed ? <Play size={18} /> : <Download size={18} />} spotlight={SPOTLIGHT.play} onClick={play}>{info.installed ? 'Play' : 'Get it on Steam'}</Button>
          <p className={HELP}>To join a server: Server Manager in the main menu, Add Server, then the address and port. The Epic Games version isn't supported by the app (it can still join the same servers).</p>
        </Card>
        <Card>
          <CardHeader icon={<Users size={18} />} title="Friends' servers" subtitle="From share codes you used. Codes never hold anyone's admin password."
            actions={nav.openJoin ? <Button icon={<Link2 size={16} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>Use a code</Button> : undefined} />
          {info.friends.length === 0
            ? <EmptyState compact icon={<Users size={22} />} title="None yet" body="When a friend sends you a share code, use it here: their server shows up with its address and the mods you need." />
            : (
              <ul className="divide-y divide-hub-border">
                {info.friends.map(f => {
                  const sum = matchSummary(f.match)
                  return (
                    <li key={`${f.address}:${f.port}`} className="py-3 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap text-sm">
                        <span className="flex-1 text-hub-text">{f.title} {f.address && <span className="font-mono text-hub-subtext">{f.address} port {f.port ?? 7777}</span>}</span>
                        {f.address && <Button size="sm" icon={<Copy size={14} />} onClick={async () => toast({ tone: (await copyText(f.address)) ? 'success' : 'danger', title: 'Address copied' })}>Copy address</Button>}
                        {f.hasPassword && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => copyPw(f)}>Copy password</Button>}
                      </div>
                      <p className={`text-sm flex items-center gap-2 ${sum.tone === 'success' ? 'text-hub-success' : 'text-hub-warn'}`}>{sum.tone === 'success' ? <CheckCircle2 size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}{sum.text}</p>
                      {f.match.some(m => m.state !== 'ok') && (
                        <ul className="text-sm text-hub-subtext space-y-1 pl-5 list-disc">
                          {f.match.filter(m => m.state !== 'ok').map(m => (
                            <li key={m.reference}>{matchLine(m)} <button className="text-hub-accent underline" onClick={() => hub().shell.openExternal(`https://ficsit.app/mod/${encodeURIComponent(m.reference)}`)}>ficsit.app</button></li>
                          ))}
                        </ul>
                      )}
                      {f.match.some(m => m.state !== 'ok') && <p className={HELP}>Get them with the Satisfactory Mod Manager (ficsit.app). <Badge tone="info">Planned</Badge> The app installing them for you.</p>}
                    </li>
                  )
                })}
              </ul>
            )}
        </Card>
        <Card>
          <CardHeader icon={<Puzzle size={18} />} title="Your game's mods" subtitle={info.installed ? `${info.clientMods.length} mod${info.clientMods.length === 1 ? '' : 's'} in your game folder. The app only reads them.` : 'Install the game to see its mods.'} />
          {info.clientMods.length > 0 && (
            <Details label="Show them">
              <ul className="text-sm text-hub-subtext space-y-1">{info.clientMods.map(m => <li key={m.reference}><span className="text-hub-text">{m.name || m.reference}</span> {m.version}</li>)}</ul>
            </Details>
          )}
          <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => hub().shell.openExternal('https://ficsit.app')}>Open ficsit.app</Button>
        </Card>
      </div>
    </div>
  )
}
