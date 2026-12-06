// A tModLoader server's mod settings: every file in its data/ModConfigs, grouped by mod, each
// in the core's form editor (the form comes from the file: see shared/modConfigs.ts).

import { useEffect, useMemo, useState } from 'react'
import { Package, FolderOpen, RefreshCw, SlidersHorizontal } from 'lucide-react'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { Badge, Button, EmptyState } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { call, hub } from './api'
import type { ServerView } from './types'
import { groupModConfigs, MOD_CONFIG_PREFIX } from './logic'
import { CopyFromGameButton } from './CopyFromGame'

export default function ModSettings({ server, openMods }: { server: ServerView; openMods: () => void }) {
  const [files, setFiles] = useState<ConfigFileDescriptor[] | null>(null)
  const [fileId, setFileId] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    setFiles(null)
    hub().configs.files('terraria', server.id).then((r: { files?: ConfigFileDescriptor[] }) => {
      if (!live) return
      const list = (r.files || []).filter(f => f.id.startsWith(MOD_CONFIG_PREFIX))
      setFiles(list)
      setFileId(id => (list.some(f => f.id === id) ? id : list[0]?.id || ''))
    }).catch(() => live && setFiles([]))
    return () => { live = false }
  }, [server.id, tick])

  const groups = useMemo(() => groupModConfigs(files || []), [files])

  if (server.variant !== 'tmodloader') {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<SlidersHorizontal size={28} />} title="Vanilla servers have no mod settings"
          body="Mod settings are for modded (tModLoader) servers. Make one on the Server tab to run mods, then their settings show up here."
          action={{ label: 'Open Mods', onClick: openMods, icon: <Package size={16} /> }} />
      </div>
    )
  }
  if (!files) return <p className="p-6 text-sm text-hub-subtext">Looking for mod settings...</p>
  if (!files.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<SlidersHorizontal size={28} />} title="No mod settings yet"
          body={<>
            A mod saves its settings file only once someone changes a setting.
            <span className="block mt-2">Change them in the game (Mod Configuration, while you're on this server), or copy the file from your own game's tModLoader/ModConfigs folder into the mod settings folder.</span>
          </>}
          action={{ label: 'Open Mods', onClick: openMods, icon: <Package size={16} /> }}
          secondary={{ label: 'Mod settings folder', onClick: () => { void call('servers:openFolder', server.id, 'modconfigs') }, icon: <FolderOpen size={16} />, variant: 'secondary' }} />
        <div className="mt-3 flex items-center justify-center gap-2">
          <CopyFromGameButton serverId={server.id} onCopied={() => setTick(t => t + 1)} variant="secondary" />
          <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => setTick(t => t + 1)}>Look again</Button>
        </div>
      </div>
    )
  }
  const file = files.find(f => f.id === fileId) || files[0]
  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      <nav aria-label="Mod settings files" className="w-64 xl:w-72 flex-shrink-0 border-r border-hub-border overflow-y-auto py-3" data-testid="tml-config-list">
        {groups.map(g => (
          <div key={g.mod} className="mb-3">
            <div className="px-4 pb-1 text-xs font-semibold text-hub-muted truncate" title={g.mod}>{g.mod}</div>
            {g.files.map(f => {
              const on = f.id === file.id
              return (
                <button key={f.id} type="button" onClick={() => setFileId(f.id)} aria-current={on ? 'true' : undefined}
                  className={`w-full text-left px-4 py-1.5 text-sm flex items-start gap-2 ${on ? 'bg-hub-accent/15 text-hub-accent' : 'text-hub-text hover:bg-hub-card'} ${f.dim ? 'opacity-60' : ''}`}>
                  {/* the whole name, on two lines if it must: cut off, "Boss Tweaks Server Con..."
                      couldn't be told apart from the next one (and wider Linux fonts cut more) */}
                  <span className="flex-1 min-w-0 break-words">{f.config}</span>
                  {f.tags.slice(0, 1).map(t => <Badge key={t} tone={tagTone(t)} className="flex-shrink-0 mt-px">{t}</Badge>)}
                </button>
              )
            })}
          </div>
        ))}
        <div className="px-4 pt-1 flex flex-col items-start gap-1">
          <CopyFromGameButton serverId={server.id} onCopied={() => setTick(t => t + 1)} />
          <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} onClick={() => setTick(t => t + 1)}>Look again</Button>
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => { void call('servers:openFolder', server.id, 'modconfigs') }}>Mod settings folder</Button>
        </div>
      </nav>
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="px-6 pt-4 pb-3 border-b border-hub-border">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-base font-semibold text-hub-text">{file.label}</h3>
            {(file.tags || []).map(t => <Badge key={t} tone={tagTone(t)}>{t}</Badge>)}
          </div>
          {file.help && <p className="text-xs text-hub-subtext mt-1 leading-relaxed max-w-3xl">{file.help}</p>}
        </div>
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <ConfigEditor key={`${file.id}:${server.id}:${tick}`} gameId="terraria" file={file} scopeId={server.id} />
        </div>
      </div>
    </div>
  )
}

function tagTone(tag: string): 'warn' | 'danger' | 'neutral' {
  if (tag === 'Damaged file' || tag === "Can't be read") return 'danger'
  if (tag === 'Client-side' || tag === 'Not installed' || tag === 'Mod off') return 'warn'
  return 'neutral'
}
