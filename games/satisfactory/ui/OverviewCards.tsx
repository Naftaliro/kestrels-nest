// Satisfactory's cards on the shell's Overview: each running server with its port and players,
// and a server the app can't control (a changed password or certificate) before it bites.

import { Globe, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../../../core/ui/ds'
import { useSf, stateOf } from './store'
import { players } from './logic'

export default function OverviewCards({ nav }: GameTabProps) {
  const { servers, states, select } = useSf()
  const live = servers.filter(s => stateOf(s, states) === 'running')
  return (
    <>
      {live.map(s => {
        const ready = s.live?.phase === 'ready'
        const problem = s.live?.phase === 'problem'
        return (
          <Card key={s.id} tone={problem ? 'warn' : ready ? 'success' : 'neutral'}>
            <CardHeader icon={problem ? <AlertTriangle size={18} /> : <Globe size={18} />}
              title={problem ? `${s.name} needs a look` : `${s.name} is ${ready ? 'ready' : 'starting'}`}
              subtitle={problem ? s.live?.apiProblem : `${players(s.live?.players ?? 0, s.live?.playerLimit)} · Friends add it in Server Manager with port ${s.port}`} />
            <Button onClick={() => { select(s.id); nav.openTab('server') }}>Open server</Button>
          </Card>
        )
      })}
    </>
  )
}
