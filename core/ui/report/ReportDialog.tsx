// "Report a problem": a short form (what happened, which game, which server, include
// diagnostics), "See what's included" with the exact text, and where it goes: the clipboard,
// a file, or a prefilled GitHub issue. The text is built and scrubbed by the main side
// (core/main/report); nothing is sent anywhere by itself.

import { useEffect, useRef, useState } from 'react'
import { ClipboardCopy, Download, Github, LifeBuoy, Loader2, RefreshCw } from 'lucide-react'
import { GAMES, gameById } from '../../../games/index'
import { projectIsPublic, reportTitle } from '../../../shared/report/report'
import { Button, Details, Dialog, Field, Switch, inputClass, toast } from '../ds'
import { useShell, type ReportRequest } from '../store'
import { copyReport, inBrowser, openIssue, saveReport } from './destinations'

interface ServerOption { id: string; name: string }
interface Built { key: string; text: string; title: string; fileName: string }

// the game opened in the shell, when the report is about it
export function ReportHost() {
  const { report, closeReport } = useShell()
  if (!report) return null
  return <ReportDialog request={report} onClose={closeReport} />
}

export default function ReportDialog({ request, onClose }: { request: ReportRequest; onClose: () => void }) {
  const [what, setWhat] = useState('')
  const [gameId, setGameId] = useState(request.gameId && gameById(request.gameId) ? request.gameId : '')
  const [serverId, setServerId] = useState(request.serverId || '')
  const [servers, setServers] = useState<ServerOption[]>([])
  const [include, setInclude] = useState(true)
  const [preview, setPreview] = useState(false)
  const [built, setBuilt] = useState<Built | null>(null)
  const [building, setBuilding] = useState(false)
  const [busy, setBusy] = useState<'copy' | 'save' | 'issue' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const browser = inBrowser()
  const github = projectIsPublic()
  const key = JSON.stringify([what.trim(), gameId, serverId, include])
  const latest = useRef(key)
  latest.current = key

  // the chosen game's servers (none: the question isn't asked)
  useEffect(() => {
    setServers([])
    if (!gameId) { setServerId(''); return }
    let gone = false
    window.hub.servers.list(gameId).then((r: { success?: boolean; servers?: ServerOption[] }) => {
      if (gone) return
      const list = (r?.servers || []).map(s => ({ id: s.id, name: s.name }))
      setServers(list)
      setServerId(id => (list.some(s => s.id === id) ? id : ''))
    }).catch(() => undefined)
    return () => { gone = true }
  }, [gameId])

  const build = async (): Promise<Built> => {
    if (built && built.key === key) return built
    const k = key
    setBuilding(true)
    setError(null)
    try {
      const r = await window.hub.report.build({ gameId: gameId || null, serverId: serverId || null, what, includeDiagnostics: include })
      if (!r.success) throw new Error(r.message)
      const b = { key: k, text: r.text, title: r.title, fileName: r.fileName }
      if (latest.current === k) setBuilt(b)
      return b
    } finally {
      setBuilding(false)
    }
  }

  // "See what's included" shows the text as it is now (rebuilt a moment after typing stops)
  useEffect(() => {
    if (!preview || (built && built.key === key)) return
    const t = setTimeout(() => { void build().catch(e => setError(e instanceof Error ? e.message : String(e))) }, built ? 700 : 0)
    return () => clearTimeout(t)
  }, [preview, key])

  const run = async (which: 'copy' | 'save' | 'issue') => {
    setBusy(which)
    setError(null)
    try {
      const b = await build()
      if (which === 'copy') {
        await copyReport(b.text)
        toast({ tone: 'success', title: 'Report copied', body: 'Paste it in a message to whoever is helping you.' })
      } else if (which === 'save') {
        const name = await saveReport(b.text, b.fileName)
        if (name) toast({ tone: 'success', title: browser ? 'Report downloaded' : 'Report saved', body: name })
      } else {
        const r = await openIssue({ title: b.title || reportTitle(what, gameById(gameId)?.name), text: b.text, what })
        if (r?.pasted) toast({ tone: 'info', title: 'The report is on your clipboard', body: 'It was too long for the link. Paste it into the issue where it says so.', timeoutMs: 15000 })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const textId = 'report-what'
  return (
    <Dialog open onClose={onClose} size="lg" title="Report a problem" initialFocus={`#${textId}`}
      icon={<div className="w-10 h-10 rounded-full bg-hub-accent/15 text-hub-accent flex items-center justify-center"><LifeBuoy size={20} /></div>}
      description="Tell us what went wrong. Nothing is sent by itself: you copy the report, save it, or open it on GitHub, and you can read all of it first."
      footer={<>
        <Button act={false} icon={<Download size={16} />} loading={busy === 'save'} disabled={!!busy} onClick={() => void run('save')}>{browser ? 'Download' : 'Save as file'}</Button>
        {github && <Button act={false} icon={<Github size={16} />} loading={busy === 'issue'} disabled={!!busy} onClick={() => void run('issue')}>Open a GitHub issue</Button>}
        <Button act={false} variant="primary" icon={<ClipboardCopy size={16} />} loading={busy === 'copy'} disabled={!!busy} onClick={() => void run('copy')}>Copy report</Button>
      </>}>
      <div className="space-y-4">
        <Field label="What happened?" htmlFor={textId} hint="What were you doing, and what did you expect instead? Any error message helps too.">
          <textarea id={textId} value={what} onChange={e => setWhat(e.target.value)} maxLength={4000} rows={4}
            placeholder="For example: I pressed Start on my Valheim server, it said Starting for a minute and then Crashed."
            className={inputClass('!h-auto py-2 resize-y min-h-[96px]')} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Which game?">
            {id => (
              <select id={id} className={inputClass()} value={gameId} onChange={e => setGameId(e.target.value)}>
                <option value="">Not about one game</option>
                {GAMES.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            )}
          </Field>
          {servers.length > 0 && (
            <Field label="Which server?" hint="Its recent log lines go in the report.">
              {id => (
                <select id={id} className={inputClass()} value={serverId} onChange={e => setServerId(e.target.value)}>
                  <option value="">None of them</option>
                  {servers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
            </Field>
          )}
        </div>
        <Switch local checked={include} onChange={setInclude} label="Include diagnostics"
          description="App and system versions, which games were found, the game's setup and recent log lines. Passwords, links, codes, addresses, names and folder paths are taken out." />
        <Details label="See what's included" onToggle={setPreview}>
          <div className="relative">
            {building && <span className="absolute right-2 top-2 flex items-center gap-1 text-hub-muted"><Loader2 size={12} className="animate-spin motion-reduce:animate-none" aria-hidden /> Updating</span>}
            <pre aria-label="The report" tabIndex={0}
              className="text-xs text-hub-subtext bg-hub-crust border border-hub-border rounded-lg p-3 overflow-auto max-h-72 select-text whitespace-pre-wrap break-words font-mono">
              {built?.text || (building ? 'Putting the report together...' : '')}
            </pre>
            {built && built.key !== key && !building && (
              <Button size="sm" variant="ghost" act={false} className="mt-1" icon={<RefreshCw size={14} />} onClick={() => void build().catch(e => setError(String(e?.message || e)))}>Show the latest</Button>
            )}
          </div>
          <p>This is exactly what gets copied, saved or put in the issue.</p>
        </Details>
        {error && <p role="alert" className="text-sm text-hub-danger">{error}</p>}
      </div>
    </Dialog>
  )
}
