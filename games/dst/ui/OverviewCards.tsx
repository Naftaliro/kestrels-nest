// Don't Starve Together's cards on the shell's Overview: each running server (ready or still
// loading its worlds), and an online server that can't start without its token.

import { Globe, KeyRound } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../../../core/ui/ds'
import { useDst, stateOf } from './store'
import { players } from './logic'

export default function OverviewCards({ nav }: GameTabProps) {
  const { servers, states, select } = useDst()
  const live = servers.filter(s => { const st = stateOf(s, states); return st === 'running' || st === 'starting' })
  const noToken = servers.filter(s => !s.running && s.access === 'internet' && s.token?.state === 'missing')
  const open = (id: string) => { select(id); nav.openTab('server') }
  return (
    <>
      {live.map(s => {
        const ready = stateOf(s, states) === 'running'
        return (
          <Card key={s.id} tone={ready ? 'success' : 'neutral'}>
            <CardHeader icon={<Globe size={18} />} title={`${s.name} is ${ready ? 'ready' : 'starting'}`} subtitle={`${players(s.live?.players.length ?? 0)}${s.caves ? ' · surface and caves' : ''}${s.access === 'home' ? ' · home network' : ''}`} />
            <Button onClick={() => open(s.id)}>Open server</Button>
          </Card>
        )
      })}
      {noToken.map(s => (
        <Card key={`t-${s.id}`} tone="warn">
          <CardHeader icon={<KeyRound size={18} />} title={`${s.name} needs its server token`} subtitle="Friends over the internet can only join with a free token from your Klei account. It takes a minute." />
          <Button onClick={() => open(s.id)}>Add the token</Button>
        </Card>
      ))}
    </>
  )
}
