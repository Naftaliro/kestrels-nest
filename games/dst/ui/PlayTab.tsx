// Don't Starve Together's Play tab: start the game through Steam, and the servers friends
// shared with a code (how to join, the mods to subscribe to first, the password copied).

import { useCallback, useEffect, useState } from 'react'
import { Play, Download, Copy, Users, Link2, ExternalLink } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Button, Card, CardHeader, EmptyState, toast } from '../../../core/ui/ds'
import { call, copyText, hub, HELP } from './api'

interface Friend { title: string; address?: string; port?: number; hasPassword: boolean; home: boolean; toGet: Array<{ id: string; name: string }>; addedAt: string }
interface PlayInfo { installed: boolean; appId: number; friends: Friend[] }

export default function PlayTab({ nav }: GameTabProps) {
  const [info, setInfo] = useState<PlayInfo | null>(null)
  const load = useCallback(() => call<PlayInfo>('play:info').then(r => r.success && setInfo(r)), [])
  useEffect(() => { void load() }, [load])
  if (!info) return <div className="p-6 text-hub-subtext">Loading...</div>
  const play = async () => {
    const ok = await hub().steam.open(info.installed ? 'run' : 'install', info.appId)
    toast(ok ? { tone: 'success', title: info.installed ? "Starting Don't Starve Together through Steam" : "Opening Don't Starve Together in Steam" } : { tone: 'danger', title: "Steam didn't open" })
  }
  const copyPw = async (f: Friend) => {
    const r = await call<{ key: string }>('play:copyFriendPassword', f.title, f.address)
    const c = r.success ? await hub().secrets.copy('dst', r.key) : r
    toast(c?.success ? { tone: 'success', title: 'Password copied' } : { tone: 'danger', title: "It wasn't copied", body: c?.message })
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Play size={20} />} title="Play Don't Starve Together" subtitle={info.installed ? 'Starts through Steam.' : "Don't Starve Together isn't installed on this computer yet."} />
          <Button variant="primary" size="lg" icon={info.installed ? <Play size={18} /> : <Download size={18} />} spotlight={SPOTLIGHT.play} onClick={play}>{info.installed ? 'Play' : 'Get it on Steam'}</Button>
          <p className={HELP}>To join a server: Browse Games and search for its name (LAN for a home-network server). With an address, press ~ in the main menu and type c_connect("address", port).</p>
        </Card>
        <Card>
          <CardHeader icon={<Users size={18} />} title="Friends' servers" subtitle="From share codes you used. A code never holds a server token."
            actions={nav.openJoin ? <Button icon={<Link2 size={16} />} spotlight={SPOTLIGHT.joinCode} onClick={() => nav.openJoin?.()}>Use a code</Button> : undefined} />
          {info.friends.length === 0
            ? <EmptyState compact icon={<Users size={22} />} title="None yet" body="When a friend sends you a share code, use it here: you see how to join and which mods to get first." />
            : (
              <ul className="divide-y divide-hub-border">
                {info.friends.map(f => {
                  const connect = f.address ? `c_connect("${f.address}"${f.port ? `, ${f.port}` : ''})` : ''
                  return (
                    <li key={`${f.title}|${f.address}`} className="py-3 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap text-sm">
                        <span className="flex-1 text-hub-text">{f.title}{f.home ? <span className="text-hub-subtext"> · home network (LAN)</span> : null}</span>
                        {connect && <Button size="sm" icon={<Copy size={14} />} onClick={async () => toast({ tone: (await copyText(connect)) ? 'success' : 'danger', title: 'Join command copied', body: 'Press ~ in the game\'s main menu and paste it.' })}>Copy join command</Button>}
                        {f.hasPassword && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => copyPw(f)}>Copy password</Button>}
                      </div>
                      {f.toGet.length > 0 && (
                        <div className="text-sm text-hub-subtext">
                          <p>Subscribe to these first (the server's other mods download by themselves):</p>
                          <ul className="mt-1 space-y-1">{f.toGet.map(m => (
                            <li key={m.id} className="flex items-center gap-2"><span className="flex-1 text-hub-text">{m.name}</span>
                              <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => call('play:openWorkshop', m.id)}>Workshop</Button></li>
                          ))}</ul>
                        </div>
                      )}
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
