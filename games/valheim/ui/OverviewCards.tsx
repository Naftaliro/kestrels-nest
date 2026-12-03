// Valheim's cards on the shell's Overview: your mod profiles, and the join code of a running
// crossplay server (the thing friends ask for).

import { useEffect, useState } from 'react'
import { Package, KeyRound, Copy } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader, toast } from '../../../core/ui/ds'
import { call, copyText } from './api'
import { useVh } from './store'
import type { ProfileView } from './types'

export default function OverviewCards({ nav }: GameTabProps) {
  const [profiles, setProfiles] = useState<ProfileView[] | null>(null)
  const { servers } = useVh()
  useEffect(() => { call<{ profiles: ProfileView[] }>('mods:sets').then(r => setProfiles(r.success ? r.profiles : [])) }, [])
  const withCode = servers.filter(s => s.live?.joinCode && s.running)
  return (
    <>
      {withCode.map(s => (
        <Card key={s.id} tone="success">
          <CardHeader icon={<KeyRound size={18} />} title={`${s.name}: join code`} subtitle="Friends type it in Valheim: Join game > Add server." />
          <div className="flex items-center gap-3">
            <span className="font-mono text-2xl tracking-[0.3em] text-hub-text">{s.live!.joinCode}</span>
            <Button icon={<Copy size={16} />} onClick={async () => toast({ tone: (await copyText(s.live!.joinCode!)) ? 'success' : 'danger', title: 'Join code copied' })}>Copy</Button>
          </div>
        </Card>
      ))}
      {profiles !== null && (
        <Card>
          <CardHeader icon={<Package size={18} />} title="Mod profiles" subtitle={profiles.length ? 'Sets of mods to play with. Your normal game stays untouched.' : 'Play with mods from Thunderstore, without changing your normal game.'} />
          {profiles.length > 0 && (
            <ul className="text-sm text-hub-text space-y-1 mb-3">
              {profiles.slice(0, 4).map(p => <li key={p.id} className="flex justify-between"><span>{p.name}</span><span className="text-hub-subtext">{p.mods} mod{p.mods === 1 ? '' : 's'}</span></li>)}
            </ul>
          )}
          <Button variant={profiles.length ? 'secondary' : 'primary'} icon={<Package size={16} />} onClick={() => nav.openTab('mods')}>{profiles.length ? 'Open Mods' : 'Make a mod profile'}</Button>
        </Card>
      )}
    </>
  )
}
