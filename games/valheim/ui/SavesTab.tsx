// Valheim's Saves tab: a server's world snapshots (made while people play and every time it
// stops), going back to one (the world as it is now is kept first), and bringing in a world
// from the game on this PC.

import { useEffect, useState, useCallback } from 'react'
import { Archive, Camera, History, Plus, Upload, Square } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorPanel, toast, humanBytes } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, FIELD, LABEL, HELP } from './api'
import { useVh } from './store'
import { snapshotReason, snapshotLabel, ago } from './logic'

interface Snap { id: string; createdAt: string; sizeBytes?: number; reason: string; undo?: boolean; manual?: boolean; label?: string; files: number; extra?: { world?: string; players?: number } }
interface SavesInfo { snapshots: Snap[]; worlds: Array<{ name: string; sizeBytes: number; modifiedAt?: number; complete: boolean }>; running: boolean }

export default function SavesTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useVh()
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
            <label className={LABEL} htmlFor="vh-saves-server">Server</label>
            <select id="vh-saves-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerSaves key={s.id} id={s.id} name={s.name} world={s.world} everyMinutes={s.snapshots.everyMinutes} />
      </div>
    </div>
  )
}

function ServerSaves({ id, name, world, everyMinutes }: { id: string; name: string; world: string; everyMinutes: number }) {
  const [info, setInfo] = useState<SavesInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<Snap | null>(null)
  const [uploading, setUploading] = useState(false)
  const { refresh } = useVh()
  const load = useCallback(() => call<SavesInfo>('saves:list', id).then(r => r.success && setInfo(r)), [id])
  useEffect(() => { void load() }, [load])

  if (!info) return null
  const snap = async () => {
    setBusy('snap'); setErr(null)
    const r = await call('saves:snapshot', id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'Backup made' }); else setErr(r.message || "The backup wasn't made.")
    load()
  }
  const doRestore = async (s: Snap) => {
    setRestoring(null); setBusy(s.id); setErr(null)
    if (info.running) {
      const st = await call('servers:stop', id)
      if (!st.success) { setBusy(null); setErr(st.message || "The server didn't stop."); return }
    }
    const r = await call<{ undoId?: string }>('saves:restore', id, s.id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'World restored', body: 'The world as it was just before is kept as a backup, in case you want it back.' })
    else setErr(r.message || "The restore didn't work.")
    load(); refresh()
  }

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Archive size={20} />} title={`${name}: world backups`}
          subtitle={everyMinutes ? `Made every ${everyMinutes} minutes while people play, and each time the server stops. Change this on the Configs tab.` : 'Made each time the server stops.'}
          actions={<Button variant="primary" icon={<Camera size={16} />} loading={busy === 'snap'} onClick={snap}>Back up now</Button>} />
        <p className="text-sm text-hub-subtext">Worlds on this server: {info.worlds.length ? info.worlds.map(w => `${w.name}${w.name === world ? ' (in use)' : ''}`).join(', ') : 'none yet (the server makes its world the first time it starts)'}</p>
        <div className="flex gap-2 mt-3">
          <Button icon={<Upload size={16} />} onClick={() => setUploading(true)}>Bring in a world from this PC</Button>
        </div>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      <Card padding="none">
        {info.snapshots.length === 0
          ? <div className="p-5"><EmptyState compact icon={<History size={22} />} title="No backups yet" body="The first one is made when the server stops, or now." action={{ label: 'Back up now', onClick: snap, icon: <Camera size={16} /> }} /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {info.snapshots.map(s => (
                <li key={s.id} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[220px]">
                    <p className="text-sm text-hub-text">{new Date(s.createdAt).toLocaleString()} <span className="text-hub-subtext">· {ago(Date.parse(s.createdAt))}</span></p>
                    <p className="text-xs text-hub-subtext">{snapshotLabel(s.label) || snapshotReason(s.reason, s.undo)}{s.extra?.world ? ` · ${s.extra.world}` : ''}{s.sizeBytes ? ` · ${humanBytes(s.sizeBytes)}` : ''}</p>
                  </div>
                  {s.undo && <Badge tone="info">Undo point</Badge>}
                  {s.manual && <Badge tone="accent" title="Backups you make yourself are never cleaned up to save space">Kept for good</Badge>}
                  <Button size="sm" icon={<History size={14} />} loading={busy === s.id} onClick={() => setRestoring(s)}>Go back to this</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <ConfirmDialog isOpen={!!restoring} title="Go back to this backup?"
        message={`${info.running ? 'The server is running: it will be stopped (it saves first). ' : ''}The world goes back to how it was ${restoring ? new Date(restoring.createdAt).toLocaleString() : ''}. The world as it is now is kept as a backup first, so you can undo this.`}
        confirmLabel={info.running ? 'Stop server and go back' : 'Go back'} onCancel={() => setRestoring(null)} onConfirm={() => restoring && doRestore(restoring)} />
      <UploadDialog open={uploading} onClose={() => setUploading(false)} id={id} running={info.running} onDone={() => { setUploading(false); load(); refresh() }} />
    </>
  )
}

function UploadDialog({ open, onClose, id, running, onDone }: { open: boolean; onClose: () => void; id: string; running: boolean; onDone: () => void }) {
  const [sources, setSources] = useState<Array<{ dir: string; worlds: Array<{ name: string; complete: boolean; modifiedAt?: number }> }> | null>(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (open) call<{ sources: NonNullable<typeof sources> }>('saves:clientWorlds').then(r => setSources(r.success ? r.sources : [])) }, [open])
  const all = (sources || []).flatMap(s => s.worlds.map(w => ({ ...w, dir: s.dir, key: `${s.dir}|${w.name}` })))
  const go = async () => {
    const w = all.find(x => x.key === pick)
    if (!w) return
    setBusy(true); setErr(null)
    const r = await call<{ warnings?: string[] }>('saves:upload', id, w.dir, w.name, true)
    setBusy(false)
    if (r.success) { toast({ tone: 'success', title: `${w.name} is now this server's world`, body: r.warnings?.join(' ') }); onDone() } else setErr(r.message || "The world wasn't copied.")
  }
  return (
    <Dialog open={open} onClose={onClose} title="Bring in a world from this PC" icon={<Upload size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!pick || running} onClick={go}>Use this world</Button></>}>
      {running && <p className="text-sm text-hub-warn mb-3 flex items-center gap-2"><Square size={14} aria-hidden />Stop the server first.</p>}
      {sources === null ? <p className="text-sm text-hub-subtext">Looking...</p> : all.length === 0
        ? <p className="text-sm text-hub-subtext">No worlds from the game were found on this PC. Worlds you play alone are in Valheim's own save folder; if you play on Steam Cloud only, start the game once so it writes them here.</p>
        : (
          <>
            <label className={LABEL} htmlFor="vh-upworld">World</label>
            <select id="vh-upworld" className={FIELD} value={pick} onChange={e => setPick(e.target.value)}>
              <option value="">Pick a world</option>
              {all.map(w => <option key={w.key} value={w.key}>{w.name}{w.modifiedAt ? ` (played ${ago(w.modifiedAt)})` : ''}</option>)}
            </select>
            <p className={HELP}>It's copied (your own game keeps its copy) and the server switches to it. The server's world as it is now is kept as a backup first.</p>
          </>
        )}
      {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
    </Dialog>
  )
}
