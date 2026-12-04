// Every mod and setting a share code or profile code would add, shown before anything is
// installed (review M3): name, version, where it comes from, and a flag on each mod that can
// run code on this PC. Settings are listed file by file.

import { Code2, FileCog } from 'lucide-react'
import { Badge } from '../ds'
import { previewSummary, type SharePreview } from '../../../shared/share/preview'

export function SharePreviewList({ preview }: { preview: SharePreview }) {
  const yours = preview.mods.filter(m => !m.serverOnly)
  const serverOnly = preview.mods.filter(m => m.serverOnly)
  return (
    <div className="space-y-2" data-testid="share-preview-list">
      <p className="text-sm text-hub-subtext">It adds {previewSummary(preview)}:</p>
      {yours.length > 0 && (
        <ul className="max-h-56 overflow-y-auto rounded-lg border border-hub-border divide-y divide-hub-border" aria-label="Mods it adds">
          {yours.map((m, i) => (
            <li key={`${m.id}-${i}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="text-hub-text truncate">{m.name}{m.version ? <span className="text-hub-muted"> {m.version}</span> : null}{m.off ? <span className="text-hub-muted"> (turned off)</span> : null}</p>
                <p className="text-xs text-hub-muted truncate">{m.name !== m.id ? `${m.id} · ` : ''}from {m.from}</p>
              </div>
              {m.runsCode && <Badge tone="warn" icon={<Code2 size={12} aria-hidden />} title="Mods are programs: this one runs on your PC when you play.">Runs code</Badge>}
            </li>
          ))}
        </ul>
      )}
      {serverOnly.length > 0 && (
        <p className="text-xs text-hub-muted">Only on the server, not added for you: {serverOnly.map(m => `${m.name}${m.version ? ` ${m.version}` : ''}`).join(', ')}.</p>
      )}
      {preview.configs.length > 0 && (
        <div className="rounded-lg border border-hub-border p-2" aria-label="Settings it changes">
          <p className="text-sm text-hub-text flex items-center gap-1.5 mb-1"><FileCog size={14} aria-hidden /> Settings it changes</p>
          <ul className="max-h-40 overflow-y-auto text-xs text-hub-subtext space-y-1">
            {preview.configs.map(c => (
              <li key={c.file}><span className="text-hub-text font-mono">{c.file}</span>
                <ul className="pl-3">{c.changes.map(x => <li key={x.key} className="font-mono truncate">{x.key} = {x.value}</li>)}</ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
