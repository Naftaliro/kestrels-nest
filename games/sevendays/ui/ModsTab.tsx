// 7 Days to Die's Mods tab: modlets for a server, and for your own game. Add one from a zip or
// a folder you downloaded (Nexus Mods, 7daystodiemods.com, the author's page): the app finds
// every mod in it (each has a ModInfo.xml), shows who needs it before anything is copied, and
// puts each in its own folder. Turn mods off and on (off: moved next to the Mods folder), take
// them out, undo the last change. Mods with program code need the anti-cheat off: said plainly.

import { useCallback, useEffect, useState } from 'react'
import { Package, Plus, Trash2, FolderOpen, FileArchive, Folder, AlertTriangle, Undo2, ShieldOff, Shield, Monitor, Server, ExternalLink } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, ErrorPanel, Segmented, Switch, toast, humanBytes } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import type { ModVerdict } from '../shared/mods'
import { call, hub, FIELD, LABEL, HELP } from './api'
import { useSeven, stateOf } from './store'
import { sideLabel } from './logic'
import type { ModView } from './types'

interface ModList { root: string | null; mods: ModView[]; builtIn: string[]; running?: boolean; eacOn?: boolean }
interface Found { name: string; id: string; version?: string; author?: string; verdict: ModVerdict; files: number }
interface Picked { token: string; name: string; found: Found[]; skipped: string[] }

export default function ModsTab({ nav }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useSeven()
  const [where, setWhere] = useState<'server' | 'client'>('server')
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <div className="flex items-end gap-4 flex-wrap">
          <Segmented value={where} onChange={setWhere} label="Mods for" className="w-80"
            options={[{ id: 'server' as const, label: 'A server', icon: <Server size={14} /> }, { id: 'client' as const, label: 'My game', icon: <Monitor size={14} /> }]} />
          {where === 'server' && servers.length > 1 && s && (
            <div className="w-72">
              <label className={LABEL} htmlFor="sd-mods-server">Server</label>
              <select id="sd-mods-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
                {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </div>
          )}
        </div>
        {where === 'server' && !s && (
          <EmptyState icon={<Package size={28} />} title="No server yet" body="Make a server first, then add modlets to it here. Mods for your own game are under My game."
            action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
        )}
        {where === 'server' && s && <ModsFor key={s.id} target={s.id} title={`${s.name}: mods`} />}
        {where === 'client' && <ModsFor key="client" target="client" title="Mods in my game" />}
      </div>
    </div>
  )
}

function ModsFor({ target, title }: { target: string; title: string }) {
  const { states, servers, refresh } = useSeven()
  const sv = target === 'client' ? null : servers.find(x => x.id === target) || null
  const running = !!sv && stateOf(sv, states) !== 'stopped' && stateOf(sv, states) !== 'crashed'
  const [list, setList] = useState<ModList | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [removing, setRemoving] = useState<ModView | null>(null)
  const [lastUndo, setLastUndo] = useState<string | null>(null)
  const load = useCallback(() => call<ModList>('mods:list', target).then(r => r.success && setList(r)), [target])
  useEffect(() => { void load() }, [load, running])
  if (!list) return null

  const pick = async (kind: 'zip' | 'folder') => {
    setErr(null)
    const r = await call<Picked & { cancelled?: boolean }>('mods:pick', kind)
    if (!r.success) { setErr(r.message || "That couldn't be read."); return }
    if (r.cancelled) return
    setPicked(r)
  }
  const install = async () => {
    if (!picked) return
    setBusy('install')
    const r = await call<{ result: { installed: Array<{ name: string; replaced: boolean; verdict: ModVerdict }>; skipped: string[]; undoId?: string } }>('mods:install', target, picked.token)
    setBusy(null)
    setPicked(null)
    if (!r.success) { setErr(r.message || "The mod wasn't added."); return }
    const need = r.result.installed.filter(m => m.verdict.playersNeedIt).length
    toast({ tone: 'success', title: r.result.installed.length === 1 ? `Added ${r.result.installed[0].name}` : `Added ${r.result.installed.length} mods`, body: target === 'client' ? undefined : need ? `Friends need ${need === 1 ? 'it' : `${need} of them`} too: a share code lists them.` : 'Only the server needs it.' })
    if (r.result.undoId) setLastUndo(r.result.undoId)
    load(); refresh()
  }
  const toggle = async (m: ModView, on: boolean) => {
    setBusy(m.folder)
    const r = await call('mods:toggle', target, m.folder, on)
    setBusy(null)
    if (!r.success) toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    load(); refresh()
  }
  const remove = async (m: ModView) => {
    setRemoving(null)
    const r = await call<{ undoId: string }>('mods:remove', target, m.folder)
    if (r.success) { setLastUndo(r.undoId); toast({ tone: 'success', title: `Removed ${m.info?.displayName || m.folder}` }) } else toast({ tone: 'danger', title: "It wasn't removed", body: r.message })
    load(); refresh()
  }
  const undo = async () => {
    if (!lastUndo) return
    const r = await call('mods:undo', target, lastUndo)
    setLastUndo(null)
    toast(r.success ? { tone: 'success', title: 'Put back as it was' } : { tone: 'danger', title: "That wasn't undone", body: r.message })
    load(); refresh()
  }
  const setEac = async (on: boolean) => {
    const r = await call<{ note?: string }>('mods:setEac', target, on)
    toast(r.success ? { tone: 'success', title: on ? 'Anti-cheat on' : 'Anti-cheat off', body: r.note } : { tone: 'danger', title: "That wasn't changed", body: r.message })
    load(); refresh()
  }

  const enabled = list.mods.filter(m => m.enabled)
  const dll = enabled.filter(m => m.verdict.needsEacOff)
  const need = enabled.filter(m => m.verdict.playersNeedIt)
  const locked = running

  return (
    <>
      <Card>
        <CardHeader level={2} icon={<Package size={20} />} title={title}
          subtitle={target === 'client'
            ? (list.root ? 'Mods your own game loads. Install the ones a friend\'s server needs here.' : "The app can't tell where your game keeps its mods on this PC.")
            : `${enabled.length} on${need.length ? ` · friends need ${need.length}` : ''}. The server sends game-rule mods (XML only) to players as they join; mods with their own pictures, models or program code every player has to install.`} />
        {locked && <p className="text-sm text-hub-warn flex items-center gap-2 mb-2"><AlertTriangle size={16} aria-hidden />The server is running: stop it to change its mods (it reads them when it starts).</p>}
        <div className="flex gap-2 flex-wrap">
          <Button variant="primary" icon={<FileArchive size={16} />} disabled={locked || (target === 'client' && !list.root)} onClick={() => pick('zip')}>Add from a zip</Button>
          <Button icon={<Folder size={16} />} disabled={locked || (target === 'client' && !list.root)} onClick={() => pick('folder')}>Add from a folder</Button>
          {target === 'client'
            ? list.root && <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => call('mods:openClientFolder')}>Open the Mods folder</Button>
            : <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => call('servers:openFolder', target, 'mods')}>Open the Mods folder</Button>}
          {lastUndo && <Button variant="ghost" icon={<Undo2 size={16} />} disabled={locked} onClick={undo}>Undo the last change</Button>}
        </div>
        <p className={HELP}>Where to get mods: Nexus Mods (nexusmods.com/7daystodie) or 7daystodiemods.com. Download the zip, then add it here. Mods made for an older game version (Alpha 20 or before) don't load.</p>
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      {target !== 'client' && (dll.length > 0 || list.eacOn === false) && (
        <Card tone={list.eacOn ? 'warn' : 'info'}>
          <CardHeader icon={list.eacOn ? <ShieldOff size={18} /> : <Shield size={18} />}
            title={list.eacOn ? `${dll.length === 1 ? 'A mod needs' : `${dll.length} mods need`} the anti-cheat off` : 'The anti-cheat (EAC) is off'}
            subtitle={list.eacOn
              ? 'Mods with program code (.dll) only load when the server runs without the anti-cheat. Turn it off here, and friends start the game with "Launch game without EAC". Console players can\'t join then.'
              : 'Friends start the game with "Launch game without EAC" (the Play tab says how). Console players and crossplay need it on.'} />
          <Switch checked={list.eacOn !== false} disabled={locked} onChange={setEac} label="Anti-cheat on" description="Takes effect when the server starts." />
        </Card>
      )}

      <Card padding="none">
        {list.mods.length === 0
          ? <div className="p-5"><EmptyState compact icon={<Package size={22} />} title="No mods yet" body={target === 'client' ? 'Mods you add here go into your game\'s Mods folder.' : 'The server runs the game as it comes. Add a modlet from a zip or folder to change it.'} /></div>
          : (
            <ul className="divide-y divide-hub-border">
              {list.mods.map(m => {
                const side = sideLabel(m.verdict)
                return (
                  <li key={m.folder + String(m.enabled)} className="px-5 py-3 flex items-start gap-3 flex-wrap">
                    <div className="flex-1 min-w-[260px]">
                      <p className="text-sm text-hub-text font-medium flex items-center gap-2 flex-wrap">
                        {m.info?.displayName || m.folder}
                        {m.info?.version && <span className="text-hub-subtext font-normal">{m.info.version}</span>}
                        {target !== 'client' && <Badge tone={side.tone}>{side.label}</Badge>}
                        {m.verdict.needsEacOff && <Badge tone="warn">Anti-cheat off</Badge>}
                        {!m.enabled && <Badge tone="neutral">Off</Badge>}
                      </p>
                      <p className="text-xs text-hub-subtext mt-0.5">{m.info?.author ? `by ${m.info.author} · ` : ''}{humanBytes(m.sizeBytes)}{m.info?.description ? ` · ${m.info.description}` : ''}</p>
                      {m.problem ? <p className="text-xs text-hub-danger mt-1">{m.problem}</p> : target !== 'client' && <p className="text-xs text-hub-subtext mt-1">{m.verdict.reason}</p>}
                      {m.info?.website && <button type="button" className="text-xs text-hub-accent hover:underline mt-1 inline-flex items-center gap-1" onClick={() => hub().shell.openExternal(m.info!.website)}><ExternalLink size={12} aria-hidden />Mod page</button>}
                    </div>
                    <div className="w-24"><Switch checked={m.enabled} disabled={locked || busy === m.folder} onChange={v => toggle(m, v)} label={m.enabled ? 'On' : 'Off'} /></div>
                    <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={locked} onClick={() => setRemoving(m)}>Remove</Button>
                  </li>
                )
              })}
            </ul>
          )}
      </Card>
      {list.builtIn.length > 0 && <p className={HELP}>The server program also comes with the game makers' own: {list.builtIn.join(', ')}. They're always on.</p>}

      <Dialog open={!!picked} onClose={() => setPicked(null)} title={picked?.found.length ? `Add ${picked.found.length === 1 ? 'this mod' : `these ${picked.found.length} mods`}?` : 'No mod in there'} icon={<Package size={18} />} size="md"
        footer={<><Button variant="ghost" onClick={() => setPicked(null)}>Cancel</Button>{!!picked?.found.length && <Button variant="primary" loading={busy === 'install'} onClick={install}>Add</Button>}</>}>
        {picked && (
          <div className="space-y-3">
            <p className="text-sm text-hub-subtext break-all">From {picked.name}</p>
            {picked.found.map(f => {
              const side = sideLabel(f.verdict)
              return (
                <div key={f.id} className="rounded-lg border border-hub-border p-3">
                  <p className="text-sm text-hub-text font-medium flex items-center gap-2 flex-wrap">{f.name}{f.version && <span className="text-hub-subtext font-normal">{f.version}</span>}{target !== 'client' && <Badge tone={side.tone}>{side.label}</Badge>}{f.verdict.needsEacOff && <Badge tone="warn">Anti-cheat off</Badge>}</p>
                  <p className="text-xs text-hub-subtext mt-1">{f.author ? `by ${f.author} · ` : ''}{f.files} files</p>
                  {target !== 'client' && <p className="text-xs text-hub-subtext mt-1">{f.verdict.reason}</p>}
                </div>
              )
            })}
            {picked.skipped.length > 0 && (
              <div className="text-xs text-hub-warn">
                <p>Left out (the game wouldn't load them):</p>
                <ul className="list-disc pl-5">{picked.skipped.map(x => <li key={x}>{x}</li>)}</ul>
              </div>
            )}
            {!picked.found.length && <p className="text-sm text-hub-subtext">Every 7 Days to Die mod has a ModInfo.xml file. Pick the zip you downloaded, or the folder that has it.</p>}
          </div>
        )}
      </Dialog>
      <ConfirmDialog isOpen={!!removing} title={`Remove ${removing?.info?.displayName || removing?.folder}?`}
        message="Its folder is taken out. You can undo it right after (Undo the last change)." confirmLabel="Remove" danger
        onConfirm={() => removing && remove(removing)} onCancel={() => setRemoving(null)} />
    </>
  )
}
