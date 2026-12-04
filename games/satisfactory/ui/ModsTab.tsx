// Satisfactory's Mods tab: the server's mods from ficsit.app (the Satisfactory Mod Repository).
// Search, add (with everything it needs: SML, the mod loader, and other mods), update, remove,
// undo the last change. Only while the server is stopped. Players need the same mods: the share
// code carries the list, and the Play tab checks a player's mods against it.

import { useCallback, useEffect, useState } from 'react'
import { Puzzle, Search, Plus, Trash2, RefreshCw, Undo2, ExternalLink, Square, Info, Download } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, toast, humanBytes } from '../../../core/ui/ds'
import { call, listen, hub, FIELD, LABEL, HELP } from './api'
import { useSf, stateOf } from './store'
import type { InstalledMod, ModSummary } from './types'

interface ModState { installed: InstalledMod[]; wanted: string[]; gameBuild: { changelist: number; gameVersion?: string } | null; target: string; running: boolean; undo?: { id: string; label: string; at: string } }
interface ChangeResult { added: string[]; updated: Array<{ reference: string; from: string; to: string }>; removed: string[] }

const modUrl = (ref: string) => `https://ficsit.app/mod/${encodeURIComponent(ref)}`

export default function ModsTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useSf()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  const s = servers.find(x => x.id === selected) || servers[0]
  if (!s) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Puzzle size={28} />} title="No server yet" body="Server mods from ficsit.app go on a server you host. Make one first."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="sf-mods-server">Server</label>
            <select id="sf-mods-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerMods key={s.id} id={s.id} installedServer={s.installed} />
      </div>
    </div>
  )
}

function changeText(r: ChangeResult): string {
  const parts = [
    r.added.length ? `added ${r.added.join(', ')}` : '',
    r.updated.length ? `updated ${r.updated.map(u => `${u.reference} to ${u.to}`).join(', ')}` : '',
    r.removed.length ? `removed ${r.removed.join(', ')}` : '',
  ].filter(Boolean)
  return parts.length ? `${parts.join('; ')}.` : 'Nothing needed changing.'
}

function ServerMods({ id, installedServer }: { id: string; installedServer: boolean }) {
  const { servers, states, refresh } = useSf()
  const s = servers.find(x => x.id === id)!
  const running = stateOf(s, states) !== 'stopped' && stateOf(s, states) !== 'crashed'
  const [st, setSt] = useState<ModState | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [line, setLine] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => call<ModState>('mods:state', id).then(r => r.success && setSt(r)), [id])
  useEffect(() => { void load() }, [load, running])
  useEffect(() => listen('mods:line', (sid: string, l: string) => { if (sid === id) setLine(l) }), [id])

  const change = async (what: string, channel: string, ...args: unknown[]) => {
    setBusy(what); setErr(null); setLine('')
    const r = await call<{ result?: ChangeResult }>(channel, id, ...args)
    setBusy(null); setLine('')
    if (r.success) toast({ tone: 'success', title: 'Mods changed', body: r.result ? changeText(r.result) : undefined }); else setErr(r.message || "The mods weren't changed.")
    load()
  }
  const stop = async () => { setBusy('stop'); await call('servers:stop', id); setBusy(null); refresh() }
  if (!st) return null
  const wanted = new Set(st.wanted)
  const deps = st.installed.filter(m => !wanted.has(m.reference))
  const mine = st.installed.filter(m => wanted.has(m.reference))
  const blocked = running || !installedServer || !!busy

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Puzzle size={20} />} title="Server mods" subtitle={st.gameBuild ? `From ficsit.app, for this server's game version ${st.gameBuild.gameVersion || ''} (build ${st.gameBuild.changelist}).` : 'Install the server first (Server tab).'}
          actions={<div className="flex gap-2">
            <Button size="sm" icon={<RefreshCw size={14} />} disabled={blocked || !st.wanted.length} loading={busy === 'update'} onClick={() => change('update', 'mods:update')}>Update all</Button>
            {st.undo && <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} disabled={blocked} loading={busy === 'undo'} onClick={() => change('undo', 'mods:undo')}>Undo last change</Button>}
          </div>} />
        {running && (
          <div className="rounded-lg border border-hub-warn/50 bg-hub-warn/10 px-4 py-3 mb-3 flex items-center gap-3" role="status">
            <p className="text-sm text-hub-text flex-1">The server loads its mods when it starts. Stop it to change them.</p>
            <Button size="sm" variant="danger" icon={<Square size={14} />} loading={busy === 'stop'} onClick={stop}>Save and stop</Button>
          </div>
        )}
        <p className="text-sm text-hub-subtext flex gap-2"><Info size={16} className="shrink-0 mt-0.5" aria-hidden />Players need the same mods, same versions, or the game won't let them join. Send them a share code: the Play tab shows each player what to get. Installing mods on players' PCs from the app is planned; for now they use the Satisfactory Mod Manager.</p>
        {line && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{line}</p>}
        {err && <div className="mt-3"><ErrorPanel compact title="The mods weren't changed" body={err} /></div>}
        {st.installed.length === 0
          ? <p className="text-sm text-hub-subtext mt-3">No mods on this server. Search below to add one.</p>
          : (
            <ul className="divide-y divide-hub-border mt-3">
              {[...mine, ...deps].map(m => (
                <li key={m.location} className="py-2 flex items-center gap-2 flex-wrap text-sm">
                  <span className="flex-1 text-hub-text">{m.name || m.reference} <span className="text-hub-subtext">{m.version || ''}</span></span>
                  {!wanted.has(m.reference) && <Badge tone="neutral">{m.hash ? 'Needed by another mod' : 'Put there by hand'}</Badge>}
                  <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => hub().shell.openExternal(modUrl(m.reference))}>ficsit.app</Button>
                  {wanted.has(m.reference) && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={blocked} loading={busy === `rm-${m.reference}`} onClick={() => change(`rm-${m.reference}`, 'mods:remove', m.reference)}>Remove</Button>}
                </li>
              ))}
            </ul>
          )}
      </Card>
      <SearchCard disabled={blocked} busy={busy} installed={new Set(st.installed.map(m => m.reference))} target={st.target} onAdd={ref => change(`add-${ref}`, 'mods:add', ref)} />
    </>
  )
}

function SearchCard({ disabled, busy, installed, target, onAdd }: { disabled: boolean; busy: string | null; installed: Set<string>; target: string; onAdd: (ref: string) => void }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<{ count: number; mods: ModSummary[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const search = async (query: string) => {
    setLoading(true); setErr(null)
    const r = await call<{ count: number; mods: ModSummary[] }>('mods:search', query, 0)
    setLoading(false)
    if (r.success) setRes(r); else setErr(r.message || "ficsit.app didn't answer.")
  }
  useEffect(() => { void search('') }, [])
  return (
    <Card>
      <CardHeader icon={<Search size={18} />} title="Find mods on ficsit.app" subtitle={q ? undefined : 'Most popular first. Only mods with a server version can go on a server.'} />
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search(q) }}>
        <input className={FIELD} aria-label="Search mods" placeholder="Search mods (for example: belts, storage, power)" value={q} onChange={e => setQ(e.target.value)} maxLength={100} />
        <Button type="submit" icon={<Search size={16} />} loading={loading}>Search</Button>
      </form>
      {err && <p className="text-sm text-hub-danger mt-2">{err}</p>}
      {res && (
        <ul className="divide-y divide-hub-border mt-3">
          {res.mods.map(m => {
            const serverOk = !!m.latest?.targets.includes(target)
            return (
              <li key={m.reference} className="py-2 flex items-center gap-3 flex-wrap text-sm">
                <div className="flex-1 min-w-[240px]">
                  <p className="text-hub-text">{m.name} <span className="text-hub-subtext">{m.latest?.version || ''}</span></p>
                  <p className="text-xs text-hub-subtext">{m.summary}</p>
                  <p className="text-xs text-hub-muted"><Download size={10} className="inline mr-1" aria-hidden />{m.downloads.toLocaleString()} downloads{m.latest?.size ? ` · ${humanBytes(m.latest.size)}` : ''}</p>
                </div>
                {!serverOk && <Badge tone="warn" title="This mod has no version for the dedicated server.">No server version</Badge>}
                {installed.has(m.reference)
                  ? <Badge tone="success">On the server</Badge>
                  : <Button size="sm" icon={<Plus size={14} />} disabled={disabled || !serverOk} loading={busy === `add-${m.reference}`} onClick={() => onAdd(m.reference)}>Add</Button>}
              </li>
            )
          })}
          {!res.mods.length && <li className="py-3 text-sm text-hub-subtext">Nothing found.</li>}
        </ul>
      )}
      <Details label="About ficsit.app mods"><p className={HELP}>ficsit.app is the community's mod site for Satisfactory. Mods are made by players, not by the game's makers or this app. Every file is checked against the checksum ficsit.app lists before it is installed, and each change can be undone.</p></Details>
    </Card>
  )
}
