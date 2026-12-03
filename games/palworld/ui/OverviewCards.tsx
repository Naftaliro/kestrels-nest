// Palworld's card on the shell's Overview: each running server's address to give friends, and
// a WorldOption warning (the server ignoring its settings) before anyone presses Start.

import { Globe, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../../../core/ui/ds'
import { usePal, stateOf } from './store'
import { players } from './logic'

export default function OverviewCards({ nav }: GameTabProps) {
  const { servers, states, select } = usePal()
  const live = servers.filter(s => stateOf(s, states) === 'running')
  const stuck = servers.filter(s => !s.running && s.world?.hasWorldOption)
  return (
    <>
      {live.map(s => (
        <Card key={s.id} tone={s.live?.ready ? 'success' : 'neutral'}>
          <CardHeader icon={<Globe size={18} />} title={`${s.name} is ${s.live?.ready ? 'ready' : 'starting'}`} subtitle={`${players(s.live?.players.length ?? 0)} · Friends join on port ${s.port}`} />
          <Button onClick={() => { select(s.id); nav.openTab('server') }}>Open server</Button>
        </Card>
      ))}
      {stuck.map(s => (
        <Card key={`wo-${s.id}`} tone="warn">
          <CardHeader icon={<AlertTriangle size={18} />} title={`${s.name}: the world ignores your settings`} subtitle="It has its own settings file. One click on the Server tab fixes it, and you can undo it." />
          <Button onClick={() => { select(s.id); nav.openTab('server') }}>Fix it</Button>
        </Card>
      ))}
    </>
  )
}
