// WorldBox's cards on the shell's Overview: who keeps the suite mods up to date (always shown
// when WorldBox Studio or the old updater is on this PC), removing the old updater (Windows,
// while it's there), and a mod count with a way in.

import { Globe2, Puzzle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Button, Card, CardHeader } from '../../../core/ui/ds'
import { useWb } from './store'
import ManagerCard from './ManagerCard'
import LegacyCard from './LegacyCard'

export default function OverviewCards({ nav }: GameTabProps) {
  const o = useWb(s => s.overview)
  if (!o || !o.found) return null
  const showManager = o.studio.installed || o.manager.manager !== 'kestrels-nest'
  return (
    <>
      {showManager && <ManagerCard view={o.manager} compact />}
      {o.platform === 'win32' && <LegacyCard where="overview" />}
      <Card>
        <CardHeader icon={<Puzzle size={18} />} title={o.mods.total ? `${o.mods.on} of ${o.mods.total} mods on` : 'No mods yet'}
          subtitle={o.nmlInstalled ? 'NeoModLoader is installed.' : "NeoModLoader isn't installed yet: the game won't load mods without it."} />
        <div className="flex gap-2 flex-wrap">
          <Button onClick={() => nav.openTab('mods')}>Open Mods</Button>
          <Button variant="ghost" icon={<Globe2 size={16} />} onClick={() => nav.openTab('saves')}>Worlds and snapshots</Button>
        </div>
      </Card>
    </>
  )
}
