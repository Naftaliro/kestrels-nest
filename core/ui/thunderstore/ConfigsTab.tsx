// The Configs tab of a Thunderstore client game: every mod's settings (.cfg) in a profile, in
// the core's form editor.

import { useEffect, useState } from 'react'
import { Settings2, Package } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { EmptyState } from '../ds'
import { ConfigEditor } from '../configs/ConfigsPanel'
import { hub, FIELD, LABEL } from './api'

export default function ThunderstoreConfigsTab({ game, nav }: GameTabProps) {
  const gid = game.id
  const [scopes, setScopes] = useState<Array<{ id: string; label: string }> | null>(null)
  const [scope, setScope] = useState<string | null>(null)
  const [files, setFiles] = useState<ConfigFileDescriptor[]>([])
  const [fileId, setFileId] = useState('')

  useEffect(() => {
    hub().configs.scopes(gid).then((r: { scopes?: Array<{ id: string; label: string }> }) => {
      const list = r.scopes || []
      setScopes(list)
      setScope(s => (s && list.some(x => x.id === s) ? s : list[0]?.id ?? null))
    })
  }, [gid])
  useEffect(() => {
    if (!scope) return
    hub().configs.files(gid, scope).then((r: { files?: ConfigFileDescriptor[] }) => {
      const list = r.files || []
      setFiles(list)
      setFileId(id => (list.some(f => f.id === id) ? id : list[0]?.id || ''))
    })
  }, [gid, scope])

  if (!scopes) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!scopes.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Mod settings show up here after you play once with a mod profile that has mods (mods write their settings when the game starts)."
          action={{ label: 'Open Mods', onClick: () => nav.openTab('mods'), icon: <Package size={16} /> }} />
      </div>
    )
  }
  const file = files.find(f => f.id === fileId)
  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
        <div className="w-72">
          <label className={LABEL} htmlFor="ts-scope">Settings for</label>
          <select id="ts-scope" className={FIELD} value={scope || ''} onChange={e => setScope(e.target.value)}>
            {scopes.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        <div className="w-72">
          <label className={LABEL} htmlFor="ts-file">Which mod</label>
          <select id="ts-file" className={FIELD} value={fileId} onChange={e => setFileId(e.target.value)} disabled={!files.length}>
            {files.map(f => <option key={f.id} value={f.id}>{f.id === 'bepinex' ? 'Mod loader (BepInEx)' : f.label.replace(/\.cfg$/i, '')}</option>)}
          </select>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        {file && scope
          ? <ConfigEditor key={`${file.id}:${scope}`} gameId={gid} file={file} scopeId={scope} />
          : <p className="p-6 text-sm text-hub-subtext">No mod settings here yet. Mods write their settings the first time the game runs with them.</p>}
      </div>
    </div>
  )
}
