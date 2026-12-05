// Terraria's Play tab: start Terraria or tModLoader through Steam, and the servers friends
// shared with a code (the address to type in Join via IP, the password copied for you).

import { useCallback, useEffect, useState } from 'react'
import { Play, Download, Copy, Users, Link2, Puzzle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, EmptyState, toast } from '../../../core/ui/ds'
import { call, copyText, hub, HELP } from './api'

interface Friend { title: string; address: string; port?: number; hasPassword: boolean; variant: 'vanilla' | 'tmodloader'; addedAt: string }
interface PlayInfo { terraria: boolean; tmodloader: boolean; appIds: { terraria: number; tmodloader: number }; friends: Friend[] }

export default function PlayTab({ nav }: GameTabProps) {
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const load = useCallback(() => call<PlayInfo>('play:info').then(r => r.success && setInfo(r)), [])
  useEffect(() => { void load() }, [load])
  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const open = async (which: 'terraria' | 'tmodloader') => {
    const have = which === 'terraria' ? info.terraria : info.tmodloader
    const name = which === 'terraria' ? 'Terraria' : 'tModLoader'
    const ok = await hub().steam.open(have ? 'run' : 'install', info.appIds[which])
    toast(ok ? { tone: 'success', title: have ? `Starting ${name} through Steam` : `Opening ${name} in Steam` } : { tone: 'danger', title: "Steam didn't open" })
  }
  const copyPw = async (f: Friend) => {
    const r = await call<{ key: string }>('play:copyFriendPassword', f.address, f.port)
    const c = r.success ? await hub().secrets.copy('terraria', r.key) : r
    toast(c?.success ? { tone: 'success', title: 'Password copied' } : { tone: 'danger', title: "It wasn't copied", body: c?.message })
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader level={2} icon={<Play size={20} />} title="Terraria" subtitle={info.terraria ? 'Starts through Steam.' : "Terraria isn't installed on this computer yet."} />
            <Button variant="primary" size="lg" icon={info.terraria ? <Play size={18} /> : <Download size={18} />} spotlight={SPOTLIGHT.play} onClick={() => open('terraria')}>{info.terraria ? 'Play' : 'Get it on Steam'}</Button>
            <p className={HELP}>For vanilla servers. To join: Multiplayer, Join via IP.</p>
          </Card>
          <Card>
            <CardHeader level={2} icon={<Puzzle size={20} />} title="tModLoader" subtitle={info.tmodloader ? 'Starts through Steam.' : 'Free on Steam (needs Terraria).'} />
            <Button size="lg" icon={info.tmodloader ? <Play size={18} /> : <Download size={18} />} onClick={() => open('tmodloader')}>{info.tmodloader ? 'Play modded' : 'Get tModLoader'}</Button>
            <p className={HELP}>For modded servers. It gets the server's mods when you join.</p>
          </Card>
        </div>
        <Card>
          <CardHeader icon={<Users size={18} />} title="Friends' servers" subtitle="From share codes you used."
            actions={nav.openJoin ? <Button icon={<Link2 size={16} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>Use a code</Button> : undefined} />
          {info.friends.length === 0
            ? <EmptyState compact icon={<Users size={22} />} title="None yet" body="When a friend sends you a share code, use it here: their server shows up with its address, and a modded server's mods get turned on in your tModLoader." />
            : (
              <ul className="divide-y divide-hub-border">
                {info.friends.map(f => {
                  const addr = `${f.address}${f.port && f.port !== 7777 ? `:${f.port}` : ''}`
                  return (
                    <li key={`${f.address}:${f.port}`} className="py-2 flex items-center gap-2 flex-wrap text-sm">
                      <span className="flex-1 text-hub-text">{f.title} <span className="font-mono text-hub-subtext">{addr}</span></span>
                      <Badge tone={f.variant === 'tmodloader' ? 'accent' : 'neutral'}>{f.variant === 'tmodloader' ? 'Modded' : 'Vanilla'}</Badge>
                      <Button size="sm" icon={<Copy size={14} />} onClick={async () => toast({ tone: (await copyText(f.address)) ? 'success' : 'danger', title: 'Address copied' })}>Copy address</Button>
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
