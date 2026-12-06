// Satisfactory's Saves tab: this server's world (its saves in the shared saves folder),
// snapshots (while people play, each time it stops, or by hand), going back to one (the world as
// it is now is kept first), and saves up to or down from the running server.

import { useEffect, useState, useCallback } from 'react'
import { Archive, Camera, History, Plus, Upload, Download, Save, HardDrive } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, toast, humanBytes } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, FIELD, LABEL, HELP } from './api'
import { useSf } from './store'
import { snapshotReason, ago, worldLine, playTime } from './logic'
import type { WorldView } from './types'

interface Snap { id: string; createdAt: string; sizeBytes?: number; reason: string; undo?: boolean; manual?: boolean; label?: string; files: number; extra?: { session?: string; players?: number; playSeconds?: number } }
interface SaveFile { saveName: string; sizeBytes: number; savedAtMs: number; autosave: boolean }
interface SavesInfo {
  snapshots: Snap[]; running: boolean; ready: boolean; installed: boolean; saveRoot: string | null
  world: (WorldView & { files: SaveFile[] }) | null
  others: Array<{ session: string; saves: number; newestAtMs: number; playSeconds: number; server: string | null }>
}

export default function SavesTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useSf()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Archive size={28} />} title="No server worlds yet" body="Backups of a server's world are made while people play and every time it stops. Make a server to start."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl space-y-4">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="sf-saves-server">Server</label>
            <select id="sf-saves-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerSaves key={s.id} id={s.id} name={s.name} session={s.sessionName} everyMinutes={s.snapshots.everyMinutes} />
      </div>
    </div>
  )
}

function ServerSaves({ id, name, session, everyMinutes }: { id: string; name: string; session: string; everyMinutes: number }) {
  const [info, setInfo] = useState<SavesInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<Snap | null>(null)
  const { refresh } = useSf()
  const load = useCallback(() => call<SavesInfo>('saves:list', id).then(r => r.success && setInfo(r)), [id])
  useEffect(() => { void load() }, [load])
  if (!info) return null

  const run = async (what: string, channel: string, ok: (r: any) => string | null, ...args: unknown[]) => {
    setBusy(what); setErr(null)
    const r = await call<any>(channel, id, ...args)
    setBusy(null)
    if (r.success) { const t = ok(r); if (t) toast({ tone: 'success', title: t }) } else setErr(r.message || "That didn't work.")
    load(); refresh()
  }
  const doRestore = async (s: Snap) => {
    setRestoring(null); setBusy(s.id); setErr(null)
    if (info.running) {
      const st = await call('servers:stop', id)
      if (!st.success) { setBusy(null); setErr(st.message || "The server didn't stop."); return }
    }
    const r = await call<{ undoId?: string }>('saves:restore', id, s.id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'World restored', body: 'The world as it was just before is kept as a backup ("Before a restore"), in case you want it back.' })
    else setErr(r.message || "The restore didn't work.")
    load(); refresh()
  }

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Archive size={20} />} title={`${name}: world backups`}
          subtitle={everyMinutes ? `Made every ${everyMinutes} minutes while people play, and each time the server stops.` : 'Made each time the server stops.'}
          actions={<Button variant="primary" icon={<Camera size={16} />} loading={busy === 'snap'} disabled={!info.world} onClick={() => run('snap', 'saves:snapshot', () => 'Backup made')}>Back up now</Button>} />
        <p className="text-sm text-hub-subtext">{worldLine(info.world, session)}</p>
        <div className="flex gap-2 mt-3 flex-wrap">
          <Button icon={<Save size={16} />} disabled={!info.ready} loading={busy === 'save'} onClick={() => run('save', 'saves:saveNow', () => 'Saved')}>Save now</Button>
          <Button icon={<Upload size={16} />} disabled={!info.ready} loading={busy === 'up'} onClick={() => run('up', 'saves:upload', (r) => r.canceled ? null : `Loaded "${r.saveName}" (world "${r.session}")`)}>Upload a save and play it</Button>
        </div>
        <p className={HELP}>{info.ready ? 'Upload: pick a .sav from this PC (your own single-player world works too). The server loads it right away; what it played before is kept as a backup.' : 'Saving now and uploading go through the running server: start it first.'}</p>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      {info.world && info.world.files.length > 0 && (
        <Card>
          <CardHeader icon={<HardDrive size={18} />} title="The server's saves of this world" subtitle="The server loads the newest one when it starts." />
          <ul className="divide-y divide-hub-border">
            {info.world.files.map(f => (
              <li key={f.saveName} className="py-2 flex items-center gap-3 flex-wrap text-sm">
                <span className="flex-1 text-hub-text">{f.saveName} <span className="text-hub-subtext">· {ago(f.savedAtMs)} · {humanBytes(f.sizeBytes)}</span></span>
                {f.autosave && <Badge tone="neutral">Autosave</Badge>}
                <Button size="sm" variant="ghost" icon={<Download size={14} />} disabled={!info.ready} loading={busy === `dl-${f.saveName}`} onClick={() => run(`dl-${f.saveName}`, 'saves:download', (r) => r.canceled ? null : `Downloaded ${r.file}`, f.saveName)}>Download</Button>
              </li>
            ))}
          </ul>
          {!info.ready && <p className={HELP}>Downloads go through the running server. While it's stopped, the files are in the saves folder (Server tab, Saves folder).</p>}
        </Card>
      )}

      <Card padding="none">
        {info.snapshots.length === 0
          ? <div className="p-5"><EmptyState compact icon={<History size={22} />} title="No backups yet" body="The first one is made when the server stops after its world has been saved." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {info.snapshots.map(s => (
                <li key={s.id} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{new Date(s.createdAt).toLocaleString()} <span className="text-hub-subtext">· {ago(Date.parse(s.createdAt))}</span></p>
                    <p className="text-xs text-hub-subtext">{s.label || snapshotReason(s.reason, s.undo)}{s.extra?.playSeconds ? ` · ${playTime(s.extra.playSeconds)}` : ''}{s.extra?.players ? ` · ${s.extra.players} online` : ''}{s.sizeBytes ? ` · ${humanBytes(s.sizeBytes)}` : ''}</p>
                  </div>
                  {s.undo && <Badge tone="info">Undo point</Badge>}
                  {s.manual && <Badge tone="accent" title="Backups you make yourself are never cleaned up to save space">Kept for good</Badge>}
                  <Button size="sm" icon={<History size={14} />} loading={busy === s.id} onClick={() => setRestoring(s)}>Go back to this</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>

      {info.others.length > 0 && (
        <Details label={`Other worlds in the saves folder (${info.others.length})`}>
          <p className={HELP}>Satisfactory keeps every server's worlds in one folder{info.saveRoot ? ` (${info.saveRoot})` : ''}. The app leaves these alone.</p>
          <ul className="text-sm text-hub-subtext mt-2 space-y-1">
            {info.others.map(o => <li key={o.session}><span className="text-hub-text">{o.session}</span> · {o.saves} save{o.saves === 1 ? '' : 's'} · {playTime(o.playSeconds)}{o.server ? ` · plays on "${o.server}"` : ''}</li>)}
          </ul>
        </Details>
      )}

      <ConfirmDialog isOpen={!!restoring} title="Go back to this backup?"
        message={`${info.running ? 'The server is running: it will be saved and stopped first. ' : ''}The world goes back to how it was ${restoring ? new Date(restoring.createdAt).toLocaleString() : ''}; this world's newer saves are put aside. The world as it is now is kept as a backup first, so you can undo this.`}
        confirmLabel={info.running ? 'Stop server and go back' : 'Go back'} onCancel={() => setRestoring(null)} onConfirm={() => restoring && doRestore(restoring)} />
    </>
  )
}
