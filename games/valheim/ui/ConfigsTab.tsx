// Valheim's Configs tab: a server's settings (world modifiers included), and the settings of
// each mod in a server's or a profile's mod set, all in the core's form editor.

import { useEffect, useState } from 'react'
import { Settings2, Plus } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { EmptyState } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { hub, FIELD, LABEL } from './api'
import { useVh, stateOf } from './store'

export default function ConfigsTab(_props: GameTabProps) {
  const [scopes, setScopes] = useState<Array<{ id: string; label: string }> | null>(null)
  const [scope, setScope] = useState<string | null>(null)
  const [files, setFiles] = useState<ConfigFileDescriptor[]>([])
  const [fileId, setFileId] = useState<string>('server')
  const { openCreate, selected, servers, states } = useVh()

  useEffect(() => {
    hub().configs.scopes('valheim').then((r: { success: boolean; scopes?: Array<{ id: string; label: string }> }) => {
      const list = r.scopes || []
      setScopes(list)
      // the server picked on the Server and Saves tabs first, like those tabs do
      setScope(s => s && list.some(x => x.id === s) ? s : list.some(x => x.id === selected) ? selected : list[0]?.id ?? null)
    })
  }, [])
  useEffect(() => {
    if (!scope) return
    hub().configs.files('valheim', scope).then((r: { files?: ConfigFileDescriptor[] }) => {
      const list = (r.files || []).filter(f => (scope.startsWith('s-') ? true : f.id !== 'server'))
      setFiles(list)
      setFileId(id => (list.some(f => f.id === id) ? id : list[0]?.id || ''))
    })
  }, [scope])

  if (!scopes) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!scopes.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Make a server to change its settings and world modifiers here. Mod settings show up once a profile or server has mods."
          action={{ label: 'Create a server', onClick: () => { openCreate(); _props.nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const file = files.find(f => f.id === fileId)
  // a running server reads its settings (and its mods theirs) when it starts, like Terraria's
  const srv = servers.find(x => x.id === scope)
  const st = srv ? stateOf(srv, states) : 'stopped'
  const on = st === 'starting' || st === 'running' || st === 'stopping'
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
        <div className="w-72">
          <label className={LABEL} htmlFor="vh-scope">Settings for</label>
          <select id="vh-scope" className={FIELD} value={scope || ''} onChange={e => setScope(e.target.value)}>
            {scopes.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        <div className="w-72">
          <label className={LABEL} htmlFor="vh-file">What</label>
          <select id="vh-file" className={FIELD} value={fileId} onChange={e => setFileId(e.target.value)} disabled={!files.length}>
            {files.map(f => <option key={f.id} value={f.id}>{f.id === 'server' ? 'Server settings and world modifiers' : `Mod: ${f.label.replace(/\.cfg$/i, '')}`}</option>)}
          </select>
        </div>
        {on && <p className="text-sm text-hub-subtext flex-1 min-w-[260px] pb-2.5">The server is running: changes count from its next start.</p>}
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        {file && scope
          ? <ConfigEditor key={`${file.id}:${scope}`} gameId="valheim" file={file} scopeId={scope} />
          : <p className="p-6 text-sm text-hub-subtext">No mod settings here yet. Mods write their settings the first time the game or server runs with them.</p>}
      </div>
    </div>
  )
}
