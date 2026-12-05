// Palworld's Play tab: start Palworld through Steam, and the servers friends shared with a
// code (address to type in Join Multiplayer Game, password copied for you).

import { useCallback, useEffect, useState } from 'react'
import { Play, Download, Copy, Users, Link2 } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Button, Card, CardHeader, EmptyState, toast } from '../../../core/ui/ds'
import { call, copyText, hub, HELP } from './api'

interface Friend { title: string; address: string; port?: number; hasPassword: boolean; addedAt: string }
interface PlayInfo { installed: boolean; proton: boolean; appId: number; friends: Friend[] }

export default function PlayTab({ nav }: GameTabProps) {
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const load = useCallback(() => call<PlayInfo>('play:info').then(r => r.success && setInfo(r)), [])
  useEffect(() => { void load() }, [load])
  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const play = async () => {
    const ok = await hub().steam.open(info.installed ? 'run' : 'install', info.appId)
    toast(ok ? { tone: 'success', title: info.installed ? 'Starting Palworld through Steam' : 'Opening Palworld in Steam' } : { tone: 'danger', title: "Steam didn't open" })
  }
  const copyPw = async (f: Friend) => {
    const r = await call<{ key: string }>('play:copyFriendPassword', f.address, f.port)
    const c = r.success ? await hub().secrets.copy('palworld', r.key) : r
    toast(c?.success ? { tone: 'success', title: 'Password copied' } : { tone: 'danger', title: "It wasn't copied", body: c?.message })
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Play size={20} />} title="Play Palworld" subtitle={info.installed ? (info.proton ? 'Runs through Steam (Proton).' : 'Starts through Steam.') : "Palworld isn't installed on this computer yet."} />
          <Button variant="primary" size="lg" icon={info.installed ? <Play size={18} /> : <Download size={18} />} spotlight={SPOTLIGHT.play} onClick={play}>{info.installed ? 'Play' : 'Get it on Steam'}</Button>
          <p className={HELP}>To join a server: Join Multiplayer Game, then type the address at the bottom.</p>
        </Card>
        <Card>
          <CardHeader icon={<Users size={18} />} title="Friends' servers" subtitle="From share codes you used. Codes never hold anyone's admin password."
            actions={nav.openJoin ? <Button icon={<Link2 size={16} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>Use a code</Button> : undefined} />
          {info.friends.length === 0
            ? <EmptyState compact icon={<Users size={22} />} title="None yet" body="When a friend sends you a share code, use it here: their server shows up with its address." />
            : (
              <ul className="divide-y divide-hub-border">
                {info.friends.map(f => {
                  const addr = `${f.address}${f.port ? `:${f.port}` : ''}`
                  return (
                    <li key={addr} className="py-2 flex items-center gap-2 flex-wrap text-sm">
                      <span className="flex-1 text-hub-text">{f.title} <span className="font-mono text-hub-subtext">{addr}</span></span>
                      <Button size="sm" icon={<Copy size={14} />} onClick={async () => toast({ tone: (await copyText(addr)) ? 'success' : 'danger', title: 'Address copied' })}>Copy address</Button>
                      {f.hasPassword && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => copyPw(f)}>Copy password</Button>}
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
