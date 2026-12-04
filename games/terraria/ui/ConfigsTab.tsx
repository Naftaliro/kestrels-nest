// Terraria's Configs tab: a server's serverconfig.txt in the core's form editor. The server
// reads it when it starts, so a change counts from the next start.

import { Settings2, Plus } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { EmptyState } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { FIELD, LABEL } from './api'
import { useTerraria, stateOf } from './store'

export default function ConfigsTab({ nav, game }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useTerraria()
  const file = (game.configs?.files || []).find(f => f.id === 'serverconfig') as ConfigFileDescriptor | undefined
  const s = servers.find(x => x.id === selected) || servers[0]
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!s || !file) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Make a server to change its settings here: join password, message of the day, Journey powers and more."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const on = stateOf(s, states) !== 'stopped' && stateOf(s, states) !== 'crashed'
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="tr-cfg-server">Settings for</label>
            <select id="tr-cfg-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <p className="text-sm text-hub-subtext flex-1 min-w-[260px]">{on ? 'The server is running: changes count from its next start.' : 'Changes count from the next start.'}{s.variant === 'tmodloader' ? ' Settings marked "Vanilla servers only" do nothing on this modded server.' : ''}</p>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <ConfigEditor key={s.id} gameId="terraria" file={file} scopeId={s.id} />
      </div>
    </div>
  )
}
