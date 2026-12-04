// 7 Days to Die's cards on the shell's Overview: each running server and how friends join, and
// a server whose mods won't load with the anti-cheat on.

import { Globe, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../../../core/ui/ds'
import { useSeven, stateOf } from './store'
import { players } from './logic'

export default function OverviewCards({ nav }: GameTabProps) {
  const { servers, states, select } = useSeven()
  const live = servers.filter(s => stateOf(s, states) === 'running')
  const eac = servers.filter(s => !s.running && s.mods.eac?.tone === 'warn')
  return (
    <>
      {live.map(s => (
        <Card key={s.id} tone={s.live?.ready ? 'success' : 'neutral'}>
          <CardHeader icon={<Globe size={18} />} title={`${s.name} is ${s.live?.ready ? 'ready' : 'starting'}`} subtitle={`${players(s.live?.players.length ?? 0)} · Friends join on port ${s.port}${s.mods.playersNeed ? ` · they need ${s.mods.playersNeed} mod${s.mods.playersNeed === 1 ? '' : 's'}` : ''}`} />
          <Button onClick={() => { select(s.id); nav.openTab('server') }}>Open server</Button>
        </Card>
      ))}
      {eac.map(s => (
        <Card key={`eac-${s.id}`} tone="warn">
          <CardHeader icon={<AlertTriangle size={18} />} title={`${s.name}: some mods won't load`} subtitle={s.mods.eac!.text} />
          <Button onClick={() => { select(s.id); nav.openTab('mods') }}>Open Mods</Button>
        </Card>
      ))}
    </>
  )
}
