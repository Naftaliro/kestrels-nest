// Palworld's Configs tab: a server's PalWorldSettings.ini in the core's form editor (six
// groups). The server rewrites the file when it starts and stops, so changes are saved only
// while it's stopped: the core refuses a save while it runs, and this tab says so up front,
// with a button to stop it.

import { useEffect, useState } from 'react'
import { Settings2, Plus, Square, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Button, EmptyState, toast } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { call, FIELD, LABEL } from './api'
import { usePal, stateOf } from './store'

export default function ConfigsTab({ nav, game }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states, refresh } = usePal()
  const [busy, setBusy] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const file = (game.configs?.files || []).find(f => f.id === 'settings') as ConfigFileDescriptor | undefined
  const s = servers.find(x => x.id === selected) || servers[0]
  const state = s ? stateOf(s, states) : 'stopped'
  const on = state !== 'stopped' && state !== 'crashed'
  // the editor reads the file again once the server has stopped (it writes it as it stops)
  useEffect(() => { setReloadKey(k => k + 1) }, [on])

  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!s || !file) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Make a server to change its rules here: rates, Pals, death penalty, building, players."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const stop = async () => {
    setBusy(true)
    const r = await call<{ saved?: boolean }>('servers:stop', s.id)
    setBusy(false)
    if (!r.success) toast({ tone: 'danger', title: "The server didn't stop", body: r.message })
    refresh()
  }
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="pw-cfg-server">Settings for</label>
            <select id="pw-cfg-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        {on && (
          <div className="flex-1 min-w-[280px] rounded-lg border border-hub-warn/50 bg-hub-warn/10 px-4 py-3 flex items-center gap-3" role="status">
            <AlertTriangle size={18} className="text-hub-warn shrink-0" aria-hidden />
            <p className="text-sm text-hub-text flex-1">Palworld rewrites these settings while the server runs, so a change made now would be lost. Stop the server, then save.</p>
            <Button size="sm" variant="danger" icon={<Square size={14} />} loading={busy || state === 'stopping'} onClick={stop}>Save and stop</Button>
          </div>
        )}
        {!on && s.world?.hasWorldOption && (
          <div className="flex-1 min-w-[280px] rounded-lg border border-hub-danger/50 bg-hub-danger/10 px-4 py-3 flex items-center gap-3" role="status">
            <AlertTriangle size={18} className="text-hub-danger shrink-0" aria-hidden />
            <p className="text-sm text-hub-text flex-1">This world has its own settings file, so the server ignores these. Fix it on the Server tab ("Use my settings").</p>
            <Button size="sm" onClick={() => nav.openTab('server')}>Open Server</Button>
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <ConfigEditor key={`${s.id}:${reloadKey}`} gameId="palworld" file={file} scopeId={s.id} />
      </div>
    </div>
  )
}
