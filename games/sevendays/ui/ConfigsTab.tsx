// 7 Days to Die's Configs tab: a server's serverconfig.xml in the core's form editor (read and
// written by the game's own XML codec, every comment kept). The server reads it when it starts,
// so saving while it runs is fine: the change takes effect at the next start. Difficulty and
// most game rules are one code since V3.0 (Game rules); the Server tab picks one for you.

import { Settings2, Plus, Info } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { EmptyState } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { FIELD, LABEL } from './api'
import { useSeven, stateOf } from './store'

export default function ConfigsTab({ nav, game }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useSeven()
  const file = (game.configs?.files || []).find(f => f.id === 'serverconfig') as ConfigFileDescriptor | undefined
  const s = servers.find(x => x.id === selected) || servers[0]
  const state = s ? stateOf(s, states) : 'stopped'
  const on = state !== 'stopped' && state !== 'crashed'

  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!s || !file) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Make a server to change its rules here: world, difficulty, land claims, zombies, players."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="sd-cfg-server">Settings for</label>
            <select id="sd-cfg-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        {on && (
          <div className="flex-1 min-w-[280px] rounded-lg border border-hub-info/50 bg-hub-info/10 px-4 py-3 flex items-center gap-3" role="status">
            <Info size={18} className="text-hub-info shrink-0" aria-hidden />
            <p className="text-sm text-hub-text flex-1">The server is running. You can save changes now: they take effect the next time it starts.</p>
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <ConfigEditor key={s.id} gameId="sevendays" file={file} scopeId={s.id} />
      </div>
    </div>
  )
}
