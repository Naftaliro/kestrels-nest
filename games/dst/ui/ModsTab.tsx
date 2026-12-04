// Don't Starve Together's Mods tab: a server's Workshop mods. Add one by its link or id (or a
// whole collection), see its real name and who needs it, turn it on or off, set its options
// from the mod's own list, and download them (the app fetches them with SteamCMD before every
// start too). Players' own mods (map icons and the like) are kept as "for friends": the share
// code tells friends to get them.

import { useCallback, useEffect, useState } from 'react'
import { Puzzle, Plus, Trash2, Download, SlidersHorizontal, ExternalLink, AlertTriangle, Users } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, Dialog, EmptyState, ErrorPanel, Switch, toast } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, listen, FIELD, LABEL, HELP } from './api'
import { useDst } from './store'
import { sideLabel, choiceOf, changedOptions } from './logic'
import type { ModsState, ModView } from './types'

export default function ModsTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useDst()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Puzzle size={28} />} title="No server for mods yet" body="Mods go on a server: make one first, then add mods from the Steam Workshop by pasting their links."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="dst-mods-server">Mods for</label>
            <select id="dst-mods-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ServerMods key={s.id} id={s.id} name={s.name} />
      </div>
    </div>
  )
}

function ServerMods({ id, name }: { id: string; name: string }) {
  const [st, setSt] = useState<ModsState | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [line, setLine] = useState('')
  const [editing, setEditing] = useState<ModView | null>(null)
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null)
  const load = useCallback(() => call<ModsState>('mods:state', id).then(r => r.success && setSt(r)), [id])
  useEffect(() => { void load() }, [load])
  useEffect(() => listen('mods:line', (sid: string, l: string) => { if (sid === id) setLine(l) }), [id])
  if (!st) return null

  const add = async () => {
    setBusy('add'); setErr(null)
    const r = await call<{ result: { added: string[]; asClientMods: string[]; already: string[]; problems: string[] } }>('mods:add', id, text)
    setBusy(null)
    if (!r.success) { setErr(r.message || "The mod wasn't added."); return }
    const res = r.result
    if (res.added.length || res.asClientMods.length) setText('')
    if (res.added.length) toast({ tone: 'success', title: `Added ${res.added.length === 1 ? res.added[0] : `${res.added.length} mods`}`, body: 'They are downloaded when the server starts, or now with "Download now".' })
    if (res.asClientMods.length) toast({ tone: 'info', title: `${res.asClientMods.join(', ')}: a players' mod`, body: 'Servers don\'t run it. It\'s kept under "For friends", and share codes tell friends to get it.' })
    if (res.already.length) toast({ tone: 'info', title: `Already on the list: ${res.already.join(', ')}` })
    if (res.problems.length) setErr(res.problems.join(' '))
    load()
  }
  const toggle = async (m: ModView, on: boolean, replace = false) => {
    const r = await call<{ note?: string }>('mods:toggle', id, m.id, on, replace)
    if (!r.success) toast({ tone: 'danger', title: "That wasn't changed", body: r.message }); else if (r.note) toast({ tone: 'info', title: r.note })
    load()
  }
  const download = async (force: boolean) => {
    setBusy('dl'); setErr(null); setLine('')
    const r = await call<{ downloaded: string[]; failed: string[] }>('mods:download', id, force)
    setBusy(null); setLine('')
    if (r.success) toast({ tone: 'success', title: r.downloaded.length ? `Downloaded ${r.downloaded.length} mod${r.downloaded.length === 1 ? '' : 's'}` : 'All mods are up to date' })
    else setErr(r.message || "The mods weren't downloaded.")
    load()
  }
  const remove = async () => {
    if (!removing) return
    const m = removing
    setRemoving(null)
    const r = await call('mods:remove', id, m.id)
    if (!r.success) toast({ tone: 'danger', title: "It wasn't removed", body: r.message })
    load()
  }

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Puzzle size={20} />} title={`${name}: mods`} subtitle="From the Steam Workshop. Friends get the ones marked Everyone by themselves when they join."
          actions={<Button icon={<Download size={16} />} loading={busy === 'dl'} disabled={st.running || !st.mods.length} onClick={() => download(false)}>Download now</Button>} />
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (text.trim()) void add() }}>
          <input className={FIELD} aria-label="Workshop link or id" placeholder="Paste a Workshop link or mod id (a collection adds all its mods)" value={text} onChange={e => setText(e.target.value)} />
          <Button type="submit" variant="primary" icon={<Plus size={16} />} loading={busy === 'add'} disabled={!text.trim()}>Add</Button>
        </form>
        <p className={HELP}>On the Workshop page, right-click the mod's title area and copy its address, or copy it from your browser.</p>
        {line && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{line}</p>}
        {st.running && <p className="text-sm text-hub-warn mt-2">The server is running: changes here are used after a restart.</p>}
        {st.problem && (
          <div className="mt-3 rounded-lg border border-hub-warn/40 bg-hub-warn/10 p-3 text-sm text-hub-text" role="alert">
            <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={16} aria-hidden />{st.problem}</p>
            <p className="text-hub-subtext mt-1">Turning a mod on or off here replaces that file with the app's list. A copy of the old one is kept next to it.</p>
          </div>
        )}
        {err && <div className="mt-3"><ErrorPanel compact title="Not everything worked" body={err} /></div>}
      </Card>

      <Card padding="none">
        {st.mods.length === 0
          ? <div className="p-5"><EmptyState compact icon={<Puzzle size={22} />} title="No mods yet" body="Paste a Workshop link above. The app shows each mod's real name and options once it's downloaded." /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {st.mods.map(m => {
                const side = sideLabel(m.side)
                return (
                  <li key={m.id} className="px-5 py-3 flex items-center gap-3 flex-wrap">
                    <div className="flex-1 min-w-[240px]">
                      <Switch checked={m.enabled} onChange={on => toggle(m, on, !!st.problem)} label={<span>{m.title}{m.version ? <span className="text-hub-subtext"> · {m.version}</span> : null}</span>}
                        description={<>{side.help}{!m.installed ? ' Not downloaded yet.' : ''}{m.optionsProblem ? ` ${m.optionsProblem}` : ''}</>} />
                    </div>
                    <Badge tone={m.side === 'all' ? 'accent' : m.side === 'server' ? 'info' : 'neutral'}>{side.label}</Badge>
                    {m.options.some(o => !o.heading) && <Button size="sm" icon={<SlidersHorizontal size={14} />} onClick={() => setEditing(m)}>Options</Button>}
                    <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} aria-label={`Open ${m.title} on the Workshop`} onClick={() => call('play:openWorkshop', m.id)} />
                    <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={`Remove ${m.title}`} onClick={() => setRemoving({ id: m.id, title: m.title })} />
                  </li>
                )
              })}
            </ul>
          )}
        {st.unknownKeys.length > 0 && <p className="px-5 pb-3 text-xs text-hub-subtext">Also turned on in the mod file, added by hand: {st.unknownKeys.join(', ')}.</p>}
      </Card>

      <Card>
        <CardHeader icon={<Users size={18} />} title="For friends" subtitle="Players' own mods you recommend (map icons, status displays). The server doesn't run them; share codes list them with links." />
        {st.clientMods.length === 0
          ? <p className="text-sm text-hub-subtext">None. Adding a players' mod above puts it here.</p>
          : <ul className="divide-y divide-hub-border">{st.clientMods.map(m => (
              <li key={m.id} className="py-2 flex items-center gap-2 text-sm">
                <span className="flex-1 text-hub-text">{m.title || `Workshop item ${m.id}`}</span>
                <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => call('play:openWorkshop', m.id)}>Workshop</Button>
                <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={`Remove ${m.title || m.id}`} onClick={() => setRemoving({ id: m.id, title: m.title || m.id })} />
              </li>
            ))}</ul>}
        <Details label="If a mod misbehaves"><p className="text-sm text-hub-subtext">Turn it off and restart the server. "Download again" fetches every mod fresh.</p>
          <Button size="sm" className="mt-2" icon={<Download size={14} />} disabled={st.running || busy === 'dl'} onClick={() => download(true)}>Download again</Button></Details>
      </Card>

      {editing && <OptionsDialog id={id} mod={editing} onClose={() => { setEditing(null); load() }} />}
      <ConfirmDialog isOpen={!!removing} title={`Remove ${removing?.title}?`} message="It's taken off this server. Its options are forgotten too." confirmLabel="Remove" danger onConfirm={remove} onCancel={() => setRemoving(null)} />
    </>
  )
}

function OptionsDialog({ id, mod, onClose }: { id: string; mod: ModView; onClose: () => void }) {
  const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(mod.options.filter(o => !o.heading).map(o => [o.name, o.choices[choiceOf(o, mod.values)]?.value ?? o.default])))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    const changes = changedOptions(mod.options, mod.values, values)
    if (!Object.keys(changes).length) { onClose(); return }
    setBusy(true)
    const r = await call<{ note?: string }>('mods:options', id, mod.id, changes)
    setBusy(false)
    if (r.success) { toast({ tone: 'success', title: 'Options saved', body: r.note }); onClose() } else toast({ tone: 'danger', title: "They weren't saved", body: r.message })
  }
  return (
    <Dialog open onClose={onClose} title={`${mod.title}: options`} icon={<SlidersHorizontal size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        {mod.optionsProblem && <p className="text-sm text-hub-warn">{mod.optionsProblem}</p>}
        {mod.options.map((o, n) => o.heading
          ? <p key={`h${n}`} className="text-sm font-semibold text-hub-text pt-2">{o.label}</p>
          : (
            <div key={o.name}>
              <label className={LABEL} htmlFor={`dst-opt-${o.name}`}>{o.label || o.name}</label>
              <select id={`dst-opt-${o.name}`} className={FIELD} value={String(o.choices.findIndex(c => c.value === values[o.name]))}
                onChange={e => setValues({ ...values, [o.name]: o.choices[Number(e.target.value)]?.value })}>
                {o.choices.map((c, i) => <option key={i} value={i}>{c.label || String(c.value)}{c.value === o.default ? ' (default)' : ''}</option>)}
              </select>
              {(o.hover || o.choices.find(c => c.value === values[o.name])?.hover) && <p className={HELP}>{o.choices.find(c => c.value === values[o.name])?.hover || o.hover}</p>}
            </div>
          ))}
      </div>
    </Dialog>
  )
}
