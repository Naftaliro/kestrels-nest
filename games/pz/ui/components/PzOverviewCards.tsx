// Project Zomboid's cards on the shell's Overview tab: the mods on each of your servers (in PZ a
// mod list belongs to a server), and the friends' servers you've added for playing.

import { useEffect, useState } from 'react'
import { Package, Gamepad2, Link2 } from 'lucide-react'
import type { GameTabProps } from '../../../../shared/games/ui'
import { useAppStore } from '../store/useAppStore'
import { pzApi } from '../api'
import { Button, Card, CardHeader } from '../../../../core/ui/ds'

export default function PzOverviewCards({ nav }: GameTabProps) {
  const { profiles, openServer } = useAppStore()
  const [friends, setFriends] = useState<number | null>(null)
  useEffect(() => {
    pzApi.client.listServers().then(r => setFriends(r.success ? (r.servers || []).length : 0)).catch(() => setFriends(0))
  }, [])

  return (
    <>
      {profiles.length > 0 && (
        <Card>
          <CardHeader icon={<Package size={18} />} title="Mods" subtitle="Each server has its own mod list." />
          <ul className="divide-y divide-hub-border -mx-1">
            {profiles.slice(0, 4).map(p => (
              <li key={p.id}>
                <button className="w-full flex items-center gap-3 px-1 py-2 min-h-[44px] rounded-lg text-left hover:bg-hub-border/40"
                  onClick={() => { openServer(p.id, 'mods'); nav.openTab('server') }}>
                  <span className="flex-1 min-w-0 text-sm text-hub-text truncate">{p.name}</span>
                  <span className="text-sm text-hub-subtext">{p.mods.length ? `${p.mods.length} mod${p.mods.length === 1 ? '' : 's'}` : 'No mods'}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {/* only once there are some: "I have a code" is on the shell's Play together card */}
      {!!friends && <Card>
        <CardHeader icon={<Gamepad2 size={18} />} title="Friends' servers"
          subtitle={`${friends} added. Start the game with their mods from Play.`} />
        <div className="flex gap-2 flex-wrap">
          <Button variant="primary" icon={<Gamepad2 size={16} />} onClick={() => nav.openTab('launch')}>Open Play</Button>
          <Button icon={<Link2 size={16} />} onClick={() => nav.openJoin?.()}>Paste a code</Button>
        </div>
      </Card>}
    </>
  )
}
