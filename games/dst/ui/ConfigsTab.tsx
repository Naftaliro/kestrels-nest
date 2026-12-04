// Don't Starve Together's Configs tab: a server's cluster.ini (the whole server) and each
// world's server.ini in the core's form editor. The worlds read them when they start, so
// changes are saved while the server is stopped; this tab says so up front, with a button to
// stop it. World settings (seasons, day length...) are on the Server tab, in plain words.

import { useEffect, useState } from 'react'
import { Settings2, Plus, Square, AlertTriangle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Button, EmptyState, Segmented, toast } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { call, FIELD, LABEL } from './api'
import { useDst, stateOf } from './store'

type FileId = 'cluster' | 'master' | 'caves'

export default function ConfigsTab({ nav, game }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states, refresh } = useDst()
  const [busy, setBusy] = useState(false)
  const [fileId, setFileId] = useState<FileId>('cluster')
  const [reloadKey, setReloadKey] = useState(0)
  const s = servers.find(x => x.id === selected) || servers[0]
  const state = s ? stateOf(s, states) : 'stopped'
  const on = state !== 'stopped' && state !== 'crashed'
  useEffect(() => { setReloadKey(k => k + 1) }, [on])
  useEffect(() => { if (s && !s.caves && fileId === 'caves') setFileId('cluster') }, [s, fileId])
  const file = (game.configs?.files || []).find(f => f.id === fileId) as ConfigFileDescriptor | undefined

  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!s || !file) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Make a server to change its settings here: name, password, players, PvP and saving."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const stop = async () => {
    setBusy(true)
    const r = await call('servers:stop', s.id)
    setBusy(false)
    if (!r.success) toast({ tone: 'danger', title: "The server didn't stop", body: r.message })
    refresh()
  }
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
        {servers.length > 1 && (
          <div className="w-64">
            <label className={LABEL} htmlFor="dst-cfg-server">Settings for</label>
            <select id="dst-cfg-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <Segmented<FileId> label="Which settings" size="sm" value={fileId} onChange={setFileId} options={[
          { id: 'cluster', label: 'Server' },
          { id: 'master', label: 'Surface world' },
          ...(s.caves ? [{ id: 'caves' as const, label: 'Caves world' }] : []),
        ]} />
        {on && (
          <div className="flex-1 min-w-[280px] rounded-lg border border-hub-warn/50 bg-hub-warn/10 px-4 py-3 flex items-center gap-3" role="status">
            <AlertTriangle size={18} className="text-hub-warn shrink-0" aria-hidden />
            <p className="text-sm text-hub-text flex-1">The worlds read these when they start. Stop the server, then save.</p>
            <Button size="sm" variant="danger" icon={<Square size={14} />} loading={busy || state === 'stopping'} onClick={stop}>Save and stop</Button>
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <ConfigEditor key={`${s.id}:${fileId}:${reloadKey}`} gameId="dst" file={file} scopeId={s.id} />
      </div>
    </div>
  )
}
