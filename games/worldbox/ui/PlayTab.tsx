// WorldBox's Play tab: start the game through Steam, play together (co-op, coop/CoopCard.tsx),
// and where the app found it (the Linux build, or the Windows build through Proton, are both fine).

import { Play, Download, FolderOpen, Puzzle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, toast } from '../../../core/ui/ds'
import { WORLDBOX_APP_ID } from '../shared/constants'
import { call, hub, HELP } from './api'
import { useWb } from './store'
import CoopCard from './coop/CoopCard'

export default function PlayTab({ nav }: GameTabProps) {
  const o = useWb(s => s.overview)
  if (!o) return <div className="p-6 text-hub-subtext">Loading...</div>
  const play = async () => {
    if (!o.found) {
      const ok = await hub().steam.open('install', WORLDBOX_APP_ID)
      toast(ok ? { tone: 'success', title: 'Opening WorldBox in Steam' } : { tone: 'danger', title: "Steam didn't open" })
      return
    }
    const r = await call('play:launch')
    toast(r.success ? { tone: 'success', title: 'Starting WorldBox through Steam' } : { tone: 'danger', title: "WorldBox didn't start", body: r.message })
  }
  const open = async (which: 'mods' | 'data' | 'saves') => {
    const r = await call('mods:openFolder', which)
    if (!r.success) toast({ tone: 'danger', title: "That folder didn't open", body: r.message })
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-6xl mx-auto space-y-4">
        <Card>
          <CardHeader level={2} icon={<Play size={20} />} title="WorldBox"
            subtitle={o.found ? (o.running ? 'WorldBox is running.' : 'Starts through Steam, with your mods as they are set on the Mods tab.') : "WorldBox isn't installed on this computer yet (or it's somewhere the app didn't look)."}
            actions={o.running ? <Badge tone="success" dot pulse>Running</Badge> : undefined} />
          <div className="flex gap-2 flex-wrap">
            <Button variant="primary" size="lg" icon={o.found ? <Play size={18} /> : <Download size={18} />} spotlight={SPOTLIGHT.play} onClick={play} disabled={o.running}>{o.found ? 'Play' : 'Get it on Steam'}</Button>
            {o.found && <Button size="lg" icon={<Puzzle size={18} />} onClick={() => nav.openTab('mods')}>Open Mods</Button>}
          </div>
          {o.found && o.mods.on > 0 && <p className={HELP}>{o.mods.on} mod{o.mods.on === 1 ? '' : 's'} on{o.nmlInstalled ? ', loaded by NeoModLoader' : ". NeoModLoader isn't installed, so the game won't load them"}.</p>}
        </Card>
        <CoopCard nav={nav} />
        {o.found && (
          <Card>
            <CardHeader icon={<FolderOpen size={18} />} title="Where WorldBox is" subtitle={o.proton ? 'The Windows build through Proton: its saves and settings are inside the Proton prefix.' : o.platform === 'linux' ? 'The Linux build.' : undefined} />
            <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-hub-subtext">Game</dt><dd className="font-mono text-hub-text break-all">{o.gameDir}</dd>
              <dt className="text-hub-subtext">Saves and settings</dt><dd className="font-mono text-hub-text break-all">{o.userDataDir}{o.userDataExists ? '' : ' (not there yet: start the game once)'}</dd>
            </dl>
            <div className="flex gap-2 flex-wrap mt-3">
              <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => open('mods')}>Mods folder</Button>
              <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => open('data')} disabled={!o.userDataExists}>Game data folder</Button>
            </div>
            {o.test && <p className={HELP}>Test tree in use (KESTRELS_NEST_WORLDBOX_TEST_ROOT): nothing here is the real game.</p>}
          </Card>
        )}
      </div>
    </div>
  )
}
