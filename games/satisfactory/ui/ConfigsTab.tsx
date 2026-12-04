// Satisfactory's Configs tab, in two parts:
//   - the server's options and the world's game settings (Satisfactory keeps them itself and
//     changes them through its HTTPS API): applied right away while it runs, or queued and
//     applied on its next start
//   - a few lines of Game.ini / Engine.ini in the core's form editor, saved only while the
//     server is stopped (it writes its ini files back when it stops)

import { useCallback, useEffect, useState } from 'react'
import { Settings2, Plus, Square, AlertTriangle, Sparkles, FileText, Save } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, Switch, toast } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { SERVER_OPTIONS, ADVANCED_SETTINGS, CREATIVE_WARNING, formValue, type ApiField } from '../shared/settings'
import { call, FIELD, LABEL, HELP } from './api'
import { useSf, stateOf } from './store'
import type { ServerView } from './types'

interface SettingsInfo { live: boolean; options: Record<string, string>; advanced: Record<string, string>; creative: boolean | null; known: boolean; pending: { options: Record<string, string>; advanced: Record<string, string> } }

export default function ConfigsTab({ nav, game }: GameTabProps) {
  const { servers, loaded, selected, select, openCreate } = useSf()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  const s = servers.find(x => x.id === selected) || servers[0]
  if (!s) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="Nothing to set up yet" body="Make a server to change its options here: autosaves, pausing when empty, players, and the game's own advanced settings."
          action={{ label: 'Create a server', onClick: () => { openCreate(); nav.openTab('server') }, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
      </div>
    )
  }
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {servers.length > 1 && (
          <div className="w-72">
            <label className={LABEL} htmlFor="sf-cfg-server">Settings for</label>
            <select id="sf-cfg-server" className={FIELD} value={s.id} onChange={e => select(e.target.value)}>
              {servers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        )}
        <ApiSettings key={`api-${s.id}`} s={s} />
        <IniFiles key={`ini-${s.id}`} s={s} files={game.configs?.files || []} />
      </div>
    </div>
  )
}

function ApiSettings({ s }: { s: ServerView }) {
  const { states } = useSf()
  const running = stateOf(s, states) === 'running'
  const ready = running && s.live?.phase === 'ready'
  const [info, setInfo] = useState<SettingsInfo | null>(null)
  const load = useCallback(() => call<SettingsInfo>('settings:get', s.id).then(r => r.success && setInfo(r)), [s.id])
  useEffect(() => { void load() }, [load, ready])
  if (!info) return null
  return (
    <>
      <FieldGroup s={s} kind="options" title="Server options" icon={<Settings2 size={18} />} fields={SERVER_OPTIONS} values={info.options} pending={info.pending.options} live={info.live} known={info.known} onDone={load} />
      <FieldGroup s={s} kind="advanced" title="Advanced game settings" icon={<Sparkles size={18} />} fields={ADVANCED_SETTINGS} values={info.advanced} pending={info.pending.advanced} live={info.live} known={info.known} onDone={load}
        warning={info.creative ? 'This world already has advanced game settings on.' : CREATIVE_WARNING} collapsed />
    </>
  )
}

function FieldGroup({ s, kind, title, icon, fields, values, pending, live, known, onDone, warning, collapsed }: {
  s: ServerView; kind: 'options' | 'advanced'; title: string; icon: React.ReactNode; fields: ApiField[]; values: Record<string, string>; pending: Record<string, string>
  live: boolean; known: boolean; onDone: () => void; warning?: string; collapsed?: boolean
}) {
  const initial = () => Object.fromEntries(fields.map(f => [f.key, formValue(f, values[f.key])]))
  const [form, setForm] = useState<Record<string, boolean | number | string>>(initial)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<Record<string, string>>({})
  useEffect(() => { setForm(initial()) }, [JSON.stringify(values)]) // eslint-disable-line react-hooks/exhaustive-deps
  const changed = fields.filter(f => form[f.key] !== formValue(f, values[f.key]))
  const save = async () => {
    setBusy(true)
    const r = await call<{ applied?: boolean; note?: string; problems?: Record<string, string> }>('settings:apply', s.id, kind === 'advanced' ? 'advanced' : 'options', Object.fromEntries(changed.map(f => [f.key, form[f.key]])))
    setBusy(false)
    setProblems(r.problems || {})
    if (r.success) toast({ tone: 'success', title: r.applied ? 'Applied on the server' : 'Saved', body: r.note }); else toast({ tone: 'danger', title: "That wasn't saved", body: r.message })
    onDone(); useSf.getState().refresh()
  }
  const body = (
    <div className="space-y-3">
      {warning && kind === 'advanced' && <p className="text-sm text-hub-warn flex gap-2"><AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden />{warning}</p>}
      <div className="grid gap-3 md:grid-cols-2">
        {fields.map(f => (
          <div key={f.key}>
            {f.type === 'bool'
              ? <Switch checked={!!form[f.key]} onChange={v => setForm({ ...form, [f.key]: v })} label={<span>{f.label}{f.key in pending ? <Badge tone="info" className="ml-2">On next start</Badge> : null}</span>} {...(f.help ? { description: f.help } : {})} />
              : (
                <div>
                  <label className={LABEL} htmlFor={`sf-${f.key}`}>{f.label}{f.type === 'minutes' ? ' (minutes)' : ''}{f.key in pending ? <Badge tone="info" className="ml-2">On next start</Badge> : null}</label>
                  {f.type === 'enum'
                    ? <select id={`sf-${f.key}`} className={FIELD} value={String(form[f.key])} onChange={e => setForm({ ...form, [f.key]: e.target.value })}>{f.options!.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                    : <input id={`sf-${f.key}`} type="number" min={f.min} max={f.max} className={FIELD} value={String(form[f.key])} onChange={e => setForm({ ...form, [f.key]: Number(e.target.value) })} />}
                  {problems[f.key] ? <p className="text-xs text-hub-danger mt-1">{problems[f.key]}</p> : f.help ? <p className={HELP}>{f.help}</p> : null}
                </div>
              )}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button variant="primary" icon={<Save size={16} />} loading={busy} disabled={!changed.length} onClick={save}>{live ? 'Apply now' : 'Save for next start'}</Button>
        <span className="text-xs text-hub-subtext">{live ? 'The server takes these right away.' : known ? 'The server is stopped: these are applied when it starts.' : 'Start the server once to see its own values; until then these are the game\'s defaults.'}</span>
      </div>
    </div>
  )
  return (
    <Card>
      <CardHeader icon={icon} title={title} subtitle={kind === 'options' ? 'How the server behaves. Satisfactory keeps these itself; the app sets them through the server.' : 'Cheats and creative mode for this world (what the game calls Advanced Game Settings).'} />
      {collapsed ? <Details label="Show them">{body}</Details> : body}
    </Card>
  )
}

function IniFiles({ s, files }: { s: ServerView; files: ConfigFileDescriptor[] }) {
  const { states, refresh } = useSf()
  const [fileId, setFileId] = useState(files[0]?.id || 'engine')
  const [busy, setBusy] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const state = stateOf(s, states)
  const on = state !== 'stopped' && state !== 'crashed'
  useEffect(() => { setReloadKey(k => k + 1) }, [on])
  const file = files.find(f => f.id === fileId)
  if (!file) return null
  const stop = async () => {
    setBusy(true)
    const r = await call('servers:stop', s.id)
    setBusy(false)
    if (!r.success) toast({ tone: 'danger', title: "The server didn't stop", body: r.message })
    refresh()
  }
  return (
    <Card padding="none">
      <div className="px-5 pt-5">
        <CardHeader icon={<FileText size={18} />} title="Server files" subtitle="A few settings that live in the server's ini files." />
        <div className="flex gap-2 flex-wrap mb-3" role="tablist" aria-label="File">
          {files.length > 1 && files.map(f => (
            <button key={f.id} role="tab" aria-selected={f.id === fileId} onClick={() => setFileId(f.id)}
              className={`h-9 px-3 rounded-lg border text-sm ${f.id === fileId ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:text-hub-text'}`}>{f.label}</button>
          ))}
        </div>
        {on && (
          <div className="rounded-lg border border-hub-warn/50 bg-hub-warn/10 px-4 py-3 mb-3 flex items-center gap-3" role="status">
            <AlertTriangle size={18} className="text-hub-warn shrink-0" aria-hidden />
            <p className="text-sm text-hub-text flex-1">The server writes these files back when it stops, so a change made now would be lost. Stop it, then save.</p>
            <Button size="sm" variant="danger" icon={<Square size={14} />} loading={busy || state === 'stopping'} onClick={stop}>Save and stop</Button>
          </div>
        )}
        {!s.installed && <p className="text-sm text-hub-subtext mb-3">Install the server first (Server tab).</p>}
      </div>
      {s.installed && <div className="h-[460px] border-t border-hub-border"><ConfigEditor key={`${s.id}:${fileId}:${reloadKey}`} gameId="satisfactory" file={file} scopeId={s.id} /></div>}
    </Card>
  )
}
