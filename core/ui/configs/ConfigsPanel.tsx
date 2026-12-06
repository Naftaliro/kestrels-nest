// The core's Configs tab, for any game: pick a file (and a server, for server files), then
// edit it in the form its schema describes, or as raw text. Files without a schema (or in a
// format without a codec) open straight in the raw editor. Every save keeps the version
// before, so "Undo last save" puts it back.

import { useEffect, useId, useMemo, useState } from 'react'
import { Save, Undo2, FileCode, SlidersHorizontal, Search, AlertTriangle, Plus, Lock, Square } from 'lucide-react'
import { EmptyState } from '../ds/EmptyState'
import { Details } from '../ds/Details'
import { Button } from '../ds/Button'
import { toast } from '../ds/Toast'
import type { ConfigDocument, ConfigFileDescriptor, GameDescriptor } from '../../../shared/games/types'
import { buildForm, validateValue, type ConfigField, type ConfigValue, type ConfigValues } from '../../../shared/config/schema'
import { formEditable } from '../../../shared/config/formats'

type Mode = 'form' | 'raw'

export default function ConfigsPanel({ game, onCreateServer }: { game: GameDescriptor; onCreateServer?: () => void }) {
  const files = game.configs?.files || []
  const [fileId, setFileId] = useState(files[0]?.id || '')
  const file = files.find(f => f.id === fileId)
  const [scopes, setScopes] = useState<Array<{ id: string; label: string }> | null>(null)
  const [scopeId, setScopeId] = useState<string | null>(null)

  useEffect(() => {
    window.hub.configs.scopes(game.id).then((r: { success: boolean; scopes?: Array<{ id: string; label: string }> }) => {
      const list = r.success ? r.scopes || [] : []
      setScopes(list)
      setScopeId(s => (s && list.some(x => x.id === s) ? s : list[0]?.id ?? null))
    }).catch(() => setScopes([]))
  }, [game.id])

  if (!files.length) return <p className="p-6 text-sm text-hub-muted">{game.name} has no config files here yet.</p>
  const needsScope = file?.scope === 'server'

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="flex items-center gap-3 px-6 py-3 border-b border-hub-border bg-hub-mantle/40 flex-wrap">
        <div className="flex gap-1">
          {files.map(f => (
            <button key={f.id} onClick={() => setFileId(f.id)}
              className={`px-3 py-1 rounded-md text-sm ${f.id === fileId ? 'bg-hub-accent/15 text-hub-accent' : 'text-hub-subtext hover:bg-hub-card'}`}>
              {f.label}
            </button>
          ))}
        </div>
        {needsScope && !!scopes?.length && (
          <label className="flex items-center gap-2 text-sm text-hub-subtext ml-auto">
            Server
            <select className="input py-1 w-56" value={scopeId || ''} onChange={e => setScopeId(e.target.value)} disabled={!scopes?.length}>
              {!scopes?.length && <option value="">No servers yet</option>}
              {scopes?.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        )}
      </div>
      {file && (!needsScope || scopeId)
        ? <ConfigEditor key={`${file.id}:${scopeId}`} gameId={game.id} file={file} scopeId={needsScope ? scopeId : null} />
        : scopes === null
          ? <p className="p-6 text-sm text-hub-muted">Loading...</p>
          : <div className="p-6 max-w-5xl"><EmptyState icon={<FileCode size={28} />} title="No server yet"
              body="These settings belong to a server. Make one and its settings show up here, ready to change."
              action={onCreateServer ? { label: 'Create a server', icon: <Plus size={16} />, onClick: onCreateServer } : undefined} /></div>}
    </div>
  )
}

export function ConfigEditor({ gameId, file, scopeId }: { gameId: string; file: ConfigFileDescriptor; scopeId: string | null }) {
  const formable = formEditable(file)
  const [mode, setMode] = useState<Mode>(formable ? 'form' : 'raw')
  const [doc, setDoc] = useState<ConfigDocument | null>(null)
  const [error, setError] = useState('')
  const [edited, setEdited] = useState<ConfigValues>({})
  const [raw, setRaw] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [unlocking, setUnlocking] = useState(false)

  const load = async () => {
    const r = await window.hub.configs.read(gameId, file.id, scopeId)
    if (!r.success) { setError(r.message || "Couldn't read it."); return }
    setDoc(r.doc); setRaw(r.doc.text); setEdited({}); setProblems({}); setError('')
  }
  useEffect(() => { void load() }, [gameId, file.id, scopeId])

  const form = useMemo(() => (doc && file.schema ? buildForm(file.schema, doc.values || {}, { advanced, query }) : null), [doc, advanced, query])
  const dirty = mode === 'form' ? Object.keys(edited).length > 0 : !!doc && raw !== doc.text

  const set = (field: ConfigField, value: ConfigValue) => {
    setEdited(e => ({ ...e, [field.key]: value }))
    const p = validateValue(field, value)
    setProblems(ps => { const n = { ...ps }; if (p) n[field.key] = p; else delete n[field.key]; return n })
  }

  // the banner's button: stop the server, then read again until the lock is gone (edits kept)
  const unlock = async () => {
    if (!doc?.lockedAction || !scopeId) return
    setUnlocking(true)
    const r = await window.hub.servers.stop(gameId, scopeId).catch((e: unknown) => ({ success: false, message: String(e) }))
    if (r && r.success === false) {
      setUnlocking(false)
      toast({ tone: 'danger', title: "The server didn't stop", body: r.message })
      return
    }
    for (let i = 0; i < 30; i++) {
      const again = await window.hub.configs.read(gameId, file.id, scopeId)
      if (again.success && !again.doc.lockedReason) { setDoc(d => (d ? { ...d, lockedReason: undefined, lockedAction: undefined } : d)); break }
      await new Promise(res => setTimeout(res, 1000))
    }
    setUnlocking(false)
  }

  const save = async () => {
    setSaving(true); setMessage(null)
    const r = mode === 'form'
      ? await window.hub.configs.writeValues(gameId, file.id, scopeId, edited)
      : await window.hub.configs.writeRaw(gameId, file.id, scopeId, raw)
    setSaving(false)
    if (r.problems) setProblems(r.problems)
    if (!r.success) { setMessage({ ok: false, text: r.message || "Couldn't save." }); return }
    setMessage({ ok: true, text: r.written?.length ? 'Saved. The server uses it from its next start.' : 'Nothing had changed.' })
    await load()
  }

  const undo = async () => {
    const r = await window.hub.configs.undo(gameId, file.id, scopeId)
    setMessage({ ok: r.success, text: r.success ? 'The version before the last save is back.' : r.message || "Couldn't undo." })
    await load()
  }

  if (error) return <p className="p-6 text-sm text-hub-red">{error}</p>
  if (!doc) return <p className="p-6 text-sm text-hub-muted">Reading the file...</p>

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* a narrow pane or a wider UI font (Linux, docs/LINUX_TEST.txt "Linux look"): the
          controls move to a second row, a button's words never break onto two lines */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-6 py-2 border-b border-hub-border">
        {formable && (
          <div role="group" aria-label="Show the file as" className="flex flex-shrink-0 rounded-md border border-hub-border overflow-hidden text-xs">
            <button type="button" aria-pressed={mode === 'form'} onClick={() => setMode('form')} className={`px-2.5 py-1 flex items-center gap-1 whitespace-nowrap ${mode === 'form' ? 'bg-hub-card text-hub-text' : 'text-hub-muted'}`}><SlidersHorizontal size={12} /> Form</button>
            <button type="button" aria-pressed={mode === 'raw'} onClick={() => setMode('raw')} className={`px-2.5 py-1 flex items-center gap-1 whitespace-nowrap ${mode === 'raw' ? 'bg-hub-card text-hub-text' : 'text-hub-muted'}`}><FileCode size={12} /> Raw file</button>
          </div>
        )}
        {mode === 'form' && (
          <>
            <div className="relative">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-hub-muted" />
              <input type="search" aria-label="Find a setting" className="input py-1 pl-7 text-xs w-52" placeholder="Find a setting" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <label className="text-xs text-hub-muted flex items-center gap-1.5 whitespace-nowrap" title="More settings, and each one's name in the file"><input type="checkbox" checked={advanced} onChange={e => setAdvanced(e.target.checked)} /> Advanced</label>
          </>
        )}
        {!doc.exists && <span className="text-xs text-hub-subtext truncate ml-2">Not made yet: saving creates it.</span>}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <span role="status" className={`text-xs empty:hidden ${message?.ok ? 'text-hub-green' : 'text-hub-red'}`}>{message?.text}</span>
          <button className="btn-ghost text-xs py-1 whitespace-nowrap" onClick={undo} title="Put back the version before the last save"><Undo2 size={12} /> Undo last save</button>
          <button className="btn-primary text-xs py-1 whitespace-nowrap" onClick={save} disabled={!dirty || saving || !!doc.lockedReason || Object.keys(problems).length > 0}
            title={doc.lockedReason || undefined}><Save size={12} /> Save</button>
        </div>
      </div>

      {mode === 'raw' ? (
        <textarea
          className="flex-1 m-4 p-3 font-mono text-xs bg-hub-crust border border-hub-border rounded-md text-hub-text resize-none select-text outline-none focus:border-hub-accent"
          spellCheck={false}
          aria-label="The raw file"
          readOnly={doc.readOnly}
          value={raw}
          onChange={e => setRaw(e.target.value)}
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-6">
          {form?.sections.map(sec => (
            <section key={sec.category}>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-hub-muted mb-2">{sec.category}</h3>
              <div className="card divide-y divide-hub-border">
                {sec.fields.map(ff => (
                  <FieldRow key={ff.field.key} field={ff.field} value={ff.field.key in edited ? edited[ff.field.key] : ff.value}
                    present={ff.present} invalidRaw={ff.invalidRaw} problem={problems[ff.field.key]} onChange={v => set(ff.field, v)} showKey={advanced} />
                ))}
              </div>
            </section>
          ))}
          {form && form.sections.length === 0 && (
            <p className="text-sm text-hub-muted">
              {query.trim() ? 'No settings match.'
                : !file.schema?.fields.length ? 'There are no settings in this file yet.'
                : advanced ? 'None of the settings in this file can be shown here: the raw file has them.'
                : 'Every setting in this file is an advanced one: turn on Advanced to see them.'}
            </p>
          )}
          {form && form.unknownKeys.length > 0 && (
            <p className="text-xs text-hub-muted">{form.unknownKeys.length} more setting(s) in the file aren't in this form. They stay as they are; the raw file shows them.</p>
          )}
        </div>
      )}

      {/* why it can't be saved right now (a server rewrites it while running), and the way out */}
      {doc.lockedReason && (
        <div role="status" data-testid="config-locked" className="mx-6 mt-2 rounded-xl border border-hub-warn/50 bg-hub-warn/10 px-4 py-3 flex items-center gap-3 flex-wrap flex-shrink-0">
          <Lock size={18} className="text-hub-warn flex-shrink-0" aria-hidden />
          <p className="text-sm text-hub-text flex-1 min-w-[16rem]">{doc.lockedReason}{dirty ? ' Your changes stay here until then.' : ''}</p>
          {doc.lockedAction?.kind === 'stop-server' && scopeId && (
            <Button size="sm" variant="primary" icon={<Square size={14} />} loading={unlocking} onClick={unlock}>{doc.lockedAction.label}</Button>
          )}
        </div>
      )}

      {/* where the file is: for whoever helps, not up front (the form and Raw file above are the editors) */}
      {doc.path && (
        <div className="px-6 py-1 border-t border-hub-border flex-shrink-0 max-h-40 overflow-y-auto">
          <Details label="File details">
            <p>{doc.exists ? 'This file is at:' : 'Saving creates it at:'}</p>
            <p className="font-mono select-text break-all">{doc.path}</p>
          </Details>
        </div>
      )}
    </div>
  )
}

function FieldRow({ field, value, present, invalidRaw, problem, onChange, showKey }: {
  field: ConfigField; value: ConfigValue; present: boolean; invalidRaw?: string; problem?: string; onChange: (v: ConfigValue) => void
  // the name in the file, for people who also edit it by hand (Advanced); a tooltip otherwise.
  // Also when 'json' values (lists, tables, colours) can be changed as JSON text
  showKey: boolean
}) {
  const [reveal, setReveal] = useState(false)
  // the label, its help and what's wrong with the value, read out with the control
  const id = useId()
  const described = [field.help && `${id}-help`, invalidRaw !== undefined && `${id}-raw`, problem && `${id}-problem`].filter(Boolean).join(' ') || undefined
  const a11y = { 'aria-labelledby': `${id}-label`, 'aria-describedby': described, 'aria-invalid': problem ? true : undefined }
  const input = (() => {
    if (field.readOnly) return <span className="text-sm text-hub-subtext font-mono truncate max-w-xs">{Array.isArray(value) ? value.join(field.separator || ',') : field.secret ? '••••••' : String(value)}</span>
    switch (field.type) {
      case 'bool':
        return (
          <button type="button" role="switch" aria-checked={value === true} {...a11y} onClick={() => onChange(value !== true)}
            className={`relative block w-10 h-6 rounded-full transition-colors ${value === true ? 'bg-hub-accent' : 'bg-hub-border'}`}>
            <span aria-hidden className={`absolute top-1 left-1 w-4 h-4 rounded-full transition-transform ${value === true ? 'translate-x-4 bg-hub-crust' : 'bg-hub-text'}`} />
          </button>
        )
      case 'json':
        return showKey
          ? <textarea className="input py-1 w-80 text-xs font-mono min-h-[2.25rem]" rows={String(value).length > 60 ? 4 : 1} spellCheck={false}
              {...a11y} value={String(value)} onChange={e => onChange(e.target.value)} />
          : <JsonPreview text={String(value)} />
      case 'int':
      case 'float':
        return <input type="number" {...a11y} className="input py-1 w-32 text-sm" min={field.min} max={field.max} step={field.step ?? (field.type === 'int' ? 1 : 0.1)}
          value={String(value)} onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
      case 'enum':
        return <select {...a11y} className="input py-1 w-56 text-sm" value={String(value)} onChange={e => onChange(e.target.value)}>
          {field.options?.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      case 'list':
        return <input {...a11y} className="input py-1 w-72 text-sm" value={Array.isArray(value) ? value.join(', ') : String(value)}
          onChange={e => onChange(e.target.value.split(',').map(x => x.trim()).filter(Boolean))} />
      case 'password':
        return <div className="flex items-center gap-1">
          <input type={reveal ? 'text' : 'password'} {...a11y} className="input py-1 w-56 text-sm" value={String(value)} onChange={e => onChange(e.target.value)} />
          <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={() => setReveal(r => !r)}>{reveal ? 'Hide' : 'Show'}</button>
        </div>
      default:
        return <input {...a11y} className="input py-1 w-72 text-sm" value={String(value)} onChange={e => onChange(e.target.value)} />
    }
  })()
  return (
    <div className="flex items-start gap-4 px-4 py-2.5">
      <div className="flex-1 min-w-0">
        <div className="text-sm text-hub-text flex items-center gap-2">
          <span id={`${id}-label`} title={showKey ? undefined : `In the file: ${field.key}`}>{field.label}</span>
          {showKey && <span className="text-[10px] font-mono text-hub-muted">{field.key}</span>}
          {!present && <span className="text-[10px] text-hub-muted">(game default)</span>}
          {field.readOnly && <span className="text-[10px] text-hub-muted">(set by the app)</span>}
        </div>
        {field.help && <p id={`${id}-help`} className="text-xs text-hub-muted mt-0.5">{field.help}</p>}
        {invalidRaw !== undefined && <p id={`${id}-raw`} className="text-xs text-hub-yellow mt-0.5 flex items-center gap-1"><AlertTriangle size={11} /> The file has "{invalidRaw}", which isn't a valid value.</p>}
        {problem && <p id={`${id}-problem`} className="text-xs text-hub-red mt-0.5">{problem}</p>}
      </div>
      <div className="flex-shrink-0 pt-0.5">{input}</div>
    </div>
  )
}

// A JSON value as it reads: text without its quotes (a colour gets a swatch), the rest as one
// short line of JSON
const COLOR = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/

function JsonPreview({ text }: { text: string }) {
  let shown = text
  let swatch: string | null = null
  try {
    const v = JSON.parse(text)
    if (typeof v === 'string') {
      shown = v
      const m = COLOR.exec(v)
      if (m) swatch = `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${Math.min(255, Number(m[4])) / 255})`
    }
  } catch { /* shown as it is */ }
  return (
    <span className="flex items-center gap-2 max-w-xs" title={text.length > 48 ? text : undefined}>
      {swatch && <span aria-hidden className="w-4 h-4 rounded border border-hub-border flex-shrink-0" style={{ background: swatch }} />}
      <span className="text-sm text-hub-subtext font-mono truncate">{shown.length > 48 ? `${shown.slice(0, 47)}…` : shown}</span>
    </span>
  )
}
