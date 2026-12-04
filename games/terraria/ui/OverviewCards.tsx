// Terraria's cards on the shell's Overview: each running server and how friends join it.

import { Globe } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../../../core/ui/ds'
import { useTerraria, stateOf } from './store'
import { players } from './logic'

export default function OverviewCards({ nav }: GameTabProps) {
  const { servers, states, select } = useTerraria()
  const live = servers.filter(s => stateOf(s, states) === 'running')
  return (
    <>
      {live.map(s => (
        <Card key={s.id} tone={s.live?.ready ? 'success' : 'neutral'}>
          <CardHeader icon={<Globe size={18} />} title={`${s.name} is ${s.live?.ready ? 'ready' : 'starting'}`} subtitle={`${players(s.live?.players.length ?? 0)} · Friends join on port ${s.port}${s.variant === 'tmodloader' ? ' with tModLoader' : ''}`} />
          <Button onClick={() => { select(s.id); nav.openTab('server') }}>Open server</Button>
        </Card>
      ))}
    </>
  )
}
