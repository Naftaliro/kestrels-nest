// The screens of a Thunderstore client game (GameUi), for games like Lethal Company and
// R.E.P.O.: a game's ui/index.ts calls thunderstoreClientUi with its id and name. The main
// side is core/main/mods/thunderstore/clientGame.ts.

import { useEffect, useState, type ReactNode } from 'react'
import { Package, Share2, Link2 } from 'lucide-react'
import type { GameNav, GameTabProps, GameUi } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../ds'
import { call, listen, useModProgress, type ProfileView } from './api'
import { clientOnboarding } from './logic'
import { lazyScreens } from '../lazyScreens'

// the tabs load on demand, one chunk for every Thunderstore client game (./screens)
const screens = lazyScreens(() => import('./screens'))
const PlayTab = screens.component('PlayTab')
const ModsTab = screens.component('ModsTab')
const ConfigsTab = screens.component('ConfigsTab')
const SavesTab = screens.component('SavesTab')

function OverviewCards({ game, nav }: GameTabProps) {
  const [v, setV] = useState<{ profiles: ProfileView[]; active: string | null } | null>(null)
  useEffect(() => { call<{ profiles: ProfileView[]; active: string | null }>(game.id, 'mods:sets').then(r => setV(r.success ? r : { profiles: [], active: null })) }, [game.id])
  if (!v) return null
  const active = v.profiles.find(p => p.id === v.active)
  return (
    <Card>
      <CardHeader icon={<Package size={18} />} title="Mods for your lobby"
        subtitle={active ? `Play uses "${active.name}" (${active.enabledMods} mod${active.enabledMods === 1 ? '' : 's'} on). Everyone in the lobby needs the same mods: share them with a code.` : 'Everyone in a lobby needs the same mods. Make a profile and share it, or use the host\'s code.'} />
      {v.profiles.length > 0 && (
        <ul className="text-sm text-hub-text space-y-1 mb-3">
          {v.profiles.slice(0, 4).map(p => <li key={p.id} className="flex justify-between"><span>{p.name}{p.id === v.active ? ' (plays)' : ''}</span><span className="text-hub-subtext">{p.mods} mod{p.mods === 1 ? '' : 's'}</span></li>)}
        </ul>
      )}
      <div className="flex gap-2 flex-wrap">
        <Button icon={<Package size={16} />} onClick={() => nav.openTab('mods')}>{v.profiles.length ? 'Open Mods' : 'Make a mod profile'}</Button>
        <Button variant="ghost" icon={<Link2 size={16} />} onClick={() => nav.openJoin?.()}>Use the host's code</Button>
        {!v.profiles.length && <span className="text-xs text-hub-subtext self-center flex items-center gap-1"><Share2 size={12} aria-hidden /> Share works once you have a profile.</span>}
      </div>
    </Card>
  )
}

export function thunderstoreClientUi(o: { id: string; name: string }): GameUi {
  function Root({ children }: { children: ReactNode; nav: GameNav }) {
    useEffect(() => listen(o.id, 'mods:progress', (msg: string) => useModProgress.getState().set(o.id, msg)), [])
    return <>{children}</>
  }
  return {
    id: o.id,
    Root,
    tabs: { launch: PlayTab, mods: ModsTab, configs: ConfigsTab, saves: SavesTab },
    OverviewCards,
    onboarding: clientOnboarding(o.name),
    preload: screens.preload,
  }
}
