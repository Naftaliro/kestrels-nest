import { useEffect, useState } from 'react'
import { Archive, FolderOpen, CheckCircle } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { formatBytes } from '../lib/profile'
import { pzApi } from '../api'
import { Button, Field, IconButton, Switch, inputClass } from '../../../../core/ui/ds'

// App settings: keep a copy of every Workshop mod the servers use, all in one folder
export default function ModBackupsCard() {
  const { profiles, setSettings } = useAppStore()
  const [status, setStatus] = useState<{ enabled: boolean; dir: string; count: number; sizeBytes?: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = async (withSize = true) => {
    const r = await pzApi.modBackups.status(withSize)
    if (r.success) setStatus({ enabled: !!r.enabled, dir: r.dir || '', count: Object.keys(r.items || {}).length, sizeBytes: r.sizeBytes })
  }
  useEffect(() => { void load() }, [])

  const configure = async (patch: { enabled?: boolean; dir?: string }) => {
    await pzApi.modBackups.configure(patch)
    setSettings(await pzApi.settings.get())
    await load(false)
  }

  const pickDir = async () => {
    const dir = await pzApi.dialog.openFolder()
    if (dir) await configure({ dir })
  }

  // every Workshop mod on any server, once, from the install that server uses
  const allMods = () => {
    const seen = new Map<string, { name: string; installDir: string }>()
    for (const p of profiles) for (const m of p.mods) if (m.workshopId && !seen.has(m.workshopId)) seen.set(m.workshopId, { name: m.name, installDir: p.serverInstallPath })
    return [...seen].map(([workshopId, m]) => ({ workshopId, ...m }))
  }

  const backupNow = async () => {
    setBusy(true)
    setMsg('')
    const r = await pzApi.modBackups.backupNow(allMods())
    setBusy(false)
    if (!r.success) { setMsg(r.message || "Couldn't make the backups."); return }
    setMsg([
      r.saved ? `Saved ${r.saved} mod${r.saved === 1 ? '' : 's'}.` : '',
      r.same ? `${r.same} already up to date.` : '',
      r.missing ? `${r.missing} not downloaded yet.` : '',
    ].filter(Boolean).join(' ') || 'Nothing to back up yet.')
    await load()
  }

  const on = !!status?.enabled

  // the same card look as the other App settings sections (sentence-case heading, the shared
  // switch, field and buttons)
  return (
    <div className="bg-hub-card border border-hub-border rounded-xl p-5 space-y-3">
      <h3 className="text-base font-semibold text-hub-text flex items-center gap-3"><Archive size={18} className="text-hub-accent" aria-hidden /> Mod backups</h3>
      <p className="text-sm text-hub-subtext">
        Keeps a copy of every Workshop mod your servers use, all in one folder. If a mod gets taken off the Workshop
        or an update breaks it, the Mods tab can switch to your saved copy.
      </p>
      <Switch checked={on} onChange={v => configure({ enabled: v })} label="Back up mods after they download"
        description="The last 2 versions of each mod are kept. Big modpacks can take a few GB." />
      {status && (
        <>
          <Field label="Saved in">
            {id => (
              <div className="flex gap-2">
                <input id={id} value={status.dir} readOnly className={inputClass('text-xs font-mono')} />
                <IconButton label="Pick another folder" variant="secondary" icon={<FolderOpen size={16} />} onClick={pickDir} />
              </div>
            )}
          </Field>
          <p className="text-xs text-hub-muted">
            {status.count > 0
              ? <><CheckCircle size={11} className="inline text-hub-success mr-1" />{status.count} mod{status.count === 1 ? '' : 's'} saved{status.sizeBytes ? `, ${formatBytes(status.sizeBytes)}` : ''}.</>
              : 'Nothing saved yet.'}
          </p>
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" loading={busy} icon={<Archive size={14} />} onClick={backupNow}>{busy ? 'Copying...' : 'Back up every mod now'}</Button>
            {status.count > 0 && (
              <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => pzApi.shell.openPath(status.dir)}>Open folder</Button>
            )}
          </div>
          {msg && <p className="text-xs text-hub-success" role="status">{msg}</p>}
        </>
      )}
    </div>
  )
}
