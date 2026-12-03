// "Find the broken mod": first what the game's log points at, then guided halving. Each step
// turns some mods off in a temporary copy (the user's profile is never touched), the user
// starts the game and answers "still broken?". "Restore my mods" is always there.

import { useEffect, useState } from 'react'
import { Stethoscope, Play, RotateCcw, ArrowLeft, AlertTriangle, CheckCircle2, Search, ChevronRight } from 'lucide-react'
import { Badge, Button, Details, Dialog, ErrorPanel, Segmented, toast } from '../ds'
import { diagnoseApi, type DiagnoseView } from './api'
import type { Suspect } from '../../../shared/mods/types'

export default function DiagnoseWizard({ gameId, gameName, onClose }: { gameId: string; gameName: string; onClose: () => void }) {
  const [view, setView] = useState<DiagnoseView | null>(null)
  const [report, setReport] = useState<{ crashed: boolean; summary: string; suspects: Suspect[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  // thorough (the default) also finds two mods that only break together; quick takes fewer starts
  const [mode, setMode] = useState<'thorough' | 'quick'>('thorough')

  useEffect(() => {
    void (async () => {
      const v = await diagnoseApi.view(gameId)
      if (v.success) setView(v.view)
      if (!v.success || !v.view.active) {
        const s = await diagnoseApi.suspects(gameId)
        if (s.success) setReport(s.report)
      }
    })()
  }, [gameId])

  const act = async (key: string, fn: () => Promise<{ success: boolean; message?: string; view?: DiagnoseView }>) => {
    setBusy(key); setErr(null)
    const r = await fn()
    setBusy(null)
    if (!r.success) { setErr(r.message || 'Something went wrong.'); return r }
    if (r.view) setView(r.view)
    return r
  }
  const restore = async (disable: boolean) => {
    const r = await act(disable ? 'disable' : 'restore', () => diagnoseApi.restore(gameId, disable))
    if (r.success) { toast({ tone: 'success', title: disable ? 'Turned it off in your profile; the rest is back as it was' : 'Your mods are back as they were' }); onClose() }
  }

  const active = !!view?.active
  const result = view?.result
  const footer = (
    <>
      {active && <Button variant="ghost" icon={<RotateCcw size={16} />} loading={busy === 'restore'} onClick={() => restore(false)}>Restore my mods</Button>}
      <span className="flex-1" />
      <Button variant="ghost" onClick={onClose}>{active ? 'Close (keep going later)' : 'Close'}</Button>
    </>
  )

  return (
    <Dialog open onClose={onClose} title="Find the broken mod" icon={<Stethoscope size={18} />} size="lg" footer={footer}
      description={active && !result ? `Step ${view!.step}, about ${view!.testsLeft} more start${view!.testsLeft === 1 ? '' : 's'} to go.` : undefined}>
      <div data-testid="diagnose-wizard" className="space-y-4">
        {err && <ErrorPanel compact title="That didn't work" body={err} />}
        {!view && <p className="text-sm text-hub-subtext">Loading...</p>}

        {view && !active && (
          <>
            <Suspects suspects={report?.suspects || []} summary={report?.summary} />
            <div className="rounded-lg border border-hub-border p-4">
              <p className="text-sm text-hub-text font-medium">Check it step by step</p>
              <p className="text-sm text-hub-subtext mt-1">
                The app turns half of the mods off, you start {gameName} and say whether the problem is still there, and it keeps the guilty half.
                A few starts find the mod (or the two mods that clash). Mods are never started without what they need.
              </p>
              <p className="text-sm text-hub-subtext mt-2">It works on a temporary copy: your profile stays exactly as it is, and "Restore my mods" puts everything back at any step.</p>
              <Segmented className="mt-3" label="How thorough" value={mode} onChange={setMode} options={[
                { id: 'thorough', label: 'Thorough', description: 'Also finds two mods that only break together' },
                { id: 'quick', label: 'Quick', description: "Fewer launches, won't catch two mods that clash" },
              ]} />
              <Button className="mt-3" variant="primary" icon={<ChevronRight size={16} />} loading={busy === 'start'} onClick={() => act('start', () => diagnoseApi.start(gameId, undefined, mode))}>Start checking</Button>
            </div>
          </>
        )}

        {active && !result && view.test && (
          <>
            {view.suspects && view.suspects.length > 0 && view.step === 1 && <Suspects suspects={view.suspects} compact />}
            <div className="rounded-lg border border-hub-accent/40 bg-hub-accent/5 p-4">
              <p className="text-sm text-hub-text font-medium">
                {view.test.on.length === 0 ? `First: ${gameName} with every mod off.` : `Now: ${view.test.on.length} of the ${view.test.total} mods on.`}
              </p>
              <p className="text-sm text-hub-subtext mt-1">Start {gameName}, do what broke before (load the world, open the menu...), then quit and answer below.</p>
              <div className="flex gap-2 mt-3 flex-wrap">
                <Button icon={<Play size={16} />} loading={busy === 'launch'} onClick={async () => {
                  const r = await act('launch', () => diagnoseApi.launch(gameId))
                  if (r.success) toast({ tone: 'info', title: `Starting ${gameName}`, body: 'Come back here when you have quit the game.' })
                }}>Start {gameName}</Button>
              </div>
              <Details label={`Which mods are on (${view.test.on.length}) and off (${view.test.off.length})`}>
                <div className="grid sm:grid-cols-2 gap-3 text-xs">
                  <ul className="space-y-0.5"><li className="text-hub-success font-medium">On</li>{view.test.on.map(m => <li key={m} className="text-hub-text">{m}</li>)}{!view.test.on.length && <li className="text-hub-subtext">none</li>}</ul>
                  <ul className="space-y-0.5"><li className="text-hub-subtext font-medium">Off</li>{view.test.off.map(m => <li key={m} className="text-hub-subtext">{m}</li>)}</ul>
                </div>
              </Details>
            </div>
            {view.autoVerdict && (
              <div className={`rounded-lg border p-3 text-sm flex gap-2 ${view.autoVerdict.broken ? 'border-hub-danger/40 text-hub-text' : 'border-hub-success/40 text-hub-text'}`} role="status">
                {view.autoVerdict.broken ? <AlertTriangle size={16} className="text-hub-danger flex-shrink-0 mt-0.5" aria-hidden /> : <CheckCircle2 size={16} className="text-hub-success flex-shrink-0 mt-0.5" aria-hidden />}
                <span>From the game's log: {view.autoVerdict.summary} {view.autoVerdict.broken ? 'That looks broken.' : 'That looks fine.'} You decide.</span>
              </div>
            )}
            <div>
              <p className="text-sm text-hub-text font-medium mb-2">Is the problem still there?</p>
              <div className="flex gap-2 flex-wrap">
                <Button variant={view.autoVerdict?.broken ? 'primary' : 'secondary'} size="lg" loading={busy === 'yes'} onClick={() => act('yes', () => diagnoseApi.answer(gameId, true))}>Still broken</Button>
                <Button variant={view.autoVerdict && !view.autoVerdict.broken ? 'primary' : 'secondary'} size="lg" loading={busy === 'no'} onClick={() => act('no', () => diagnoseApi.answer(gameId, false))}>Works now</Button>
                {view.canGoBack && <Button variant="ghost" icon={<ArrowLeft size={16} />} loading={busy === 'back'} onClick={() => act('back', () => diagnoseApi.back(gameId))}>I answered wrong, go back</Button>}
              </div>
            </div>
          </>
        )}

        {active && result && <ResultView result={result} gameName={gameName} busy={busy} onDisable={() => restore(true)} onRestore={() => restore(false)} />}
      </div>
    </Dialog>
  )
}

function Suspects({ suspects, summary, compact }: { suspects: Suspect[]; summary?: string; compact?: boolean }) {
  if (!suspects.length) {
    return compact ? null : (
      <div className="rounded-lg border border-hub-border p-4 flex gap-3">
        <Search size={18} className="text-hub-subtext flex-shrink-0 mt-0.5" aria-hidden />
        <p className="text-sm text-hub-subtext">The game's last log doesn't point at a mod{summary && summary !== 'No mod problems in the log.' ? ` (${summary})` : ''}. Checking step by step finds it anyway.</p>
      </div>
    )
  }
  return (
    <div className="rounded-lg border border-hub-warn/40 p-4">
      <p className="text-sm text-hub-text font-medium flex items-center gap-2"><AlertTriangle size={16} className="text-hub-warn" aria-hidden />Likely culprits from the game's last log</p>
      {summary && <p className="text-xs text-hub-subtext mt-1">{summary}</p>}
      <ol className="mt-2 space-y-2">
        {suspects.slice(0, compact ? 2 : 5).map((s, i) => (
          <li key={s.modId} className="text-sm">
            <span className="flex items-center gap-2 flex-wrap">
              <span className="text-hub-text font-medium">{s.name}</span>
              {i === 0 && <Badge tone="warn">Most likely</Badge>}
              <span className="text-hub-subtext">{s.reasons.join('; ')}</span>
            </span>
            {!compact && s.evidence.length > 0 && (
              <Details label="The log lines">
                <pre className="text-[11px] leading-snug text-hub-subtext whitespace-pre-wrap break-all bg-hub-base rounded p-2">{s.evidence.join('\n')}</pre>
              </Details>
            )}
          </li>
        ))}
      </ol>
      {!compact && <p className="text-xs text-hub-subtext mt-2">A log can blame the wrong mod (one mod's error can be caused by another). Checking step by step is sure.</p>}
    </div>
  )
}

function ResultView({ result, gameName, busy, onDisable, onRestore }: { result: NonNullable<DiagnoseView['result']>; gameName: string; busy: string | null; onDisable: () => void; onRestore: () => void }) {
  if (result.kind === 'not-mods') {
    return (
      <div className="rounded-lg border border-hub-info/40 p-4">
        <p className="text-sm text-hub-text font-medium">It isn't a mod</p>
        <p className="text-sm text-hub-subtext mt-1">{gameName} has the problem with every mod off, so a mod isn't the cause. Checking the game's files in Steam (Properties, Installed files, Verify) is a good next step.</p>
        <Button className="mt-3" variant="primary" icon={<RotateCcw size={16} />} loading={busy === 'restore'} onClick={onRestore}>Restore my mods</Button>
      </div>
    )
  }
  if (result.kind === 'many' && result.quickMiss) {
    return (
      <div className="rounded-lg border border-hub-warn/40 bg-hub-warn/5 p-4" role="status">
        <p className="text-base text-hub-text font-semibold flex items-center gap-2"><AlertTriangle size={18} className="text-hub-warn" aria-hidden />It isn't one mod on its own</p>
        <p className="text-sm text-hub-subtext mt-1">The quick check narrowed it to one mod, but {gameName} works with just that one on. Most likely two mods clash, which only the thorough check can find.</p>
        <p className="text-sm text-hub-subtext mt-2">Next: restore your mods and run the check again with "Thorough".</p>
        <div className="flex gap-2 flex-wrap mt-3">
          <Button variant="primary" icon={<RotateCcw size={16} />} loading={busy === 'restore'} onClick={onRestore}>Restore my mods</Button>
        </div>
      </div>
    )
  }
  const title = result.kind === 'one' ? `Found it: ${result.mods[0]}` : result.kind === 'pair' ? `Found it: ${result.mods[0]} and ${result.mods[1]} clash` : 'It takes several mods together'
  return (
    <div className="rounded-lg border border-hub-success/40 bg-hub-success/5 p-4" role="status">
      <p className="text-base text-hub-text font-semibold flex items-center gap-2"><CheckCircle2 size={18} className="text-hub-success" aria-hidden />{title}</p>
      {result.kind === 'one' && <p className="text-sm text-hub-subtext mt-1">With it on, the problem is there; with it off, it's gone.{result.needs.length ? ` (It was tested together with what it needs: ${result.needs.join(', ')}.)` : ''}</p>}
      {result.kind === 'pair' && <p className="text-sm text-hub-subtext mt-1">Each works on its own; together they break. Turning off either one fixes it; check both mods' pages for a known clash.</p>}
      {result.kind === 'many' && <p className="text-sm text-hub-subtext mt-1">It narrowed it down to these, but no single mod or pair: {result.mods.join(', ')}.</p>}
      <p className="text-sm text-hub-subtext mt-2">Next: look for an update of {result.kind === 'one' ? 'it' : 'them'}, or keep {result.kind === 'one' ? 'it' : 'them'} off for now.</p>
      <div className="flex gap-2 flex-wrap mt-3">
        {result.kind !== 'many' && <Button variant="primary" loading={busy === 'disable'} onClick={onDisable}>Turn {result.kind === 'one' ? 'it' : 'both'} off in my profile and restore the rest</Button>}
        <Button icon={<RotateCcw size={16} />} loading={busy === 'restore'} onClick={onRestore}>Just restore my mods</Button>
      </div>
    </div>
  )
}
