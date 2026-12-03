// Bringing a co-op world (hosted from this PC in the game) onto a server, step by step: pick
// the world, see what happens (copied, never moved; its own settings file left behind), learn
// what happens to the host's character, then copy it. Nothing in the save files is edited.

import { useEffect, useState } from 'react'
import { Upload, Square, ExternalLink, ArrowLeft } from 'lucide-react'
import { Button, Dialog, ErrorPanel, Stepper, toast } from '../../../core/ui/ds'
import { call, hub, FIELD, LABEL, HELP } from './api'
import { ago, HOST_CHOICE_NOTE, THIRD_PARTY_TOOLS } from './logic'

interface CoopWorld { dir: string; worldId: string; account: string; modifiedAtMs?: number; sizeBytes: number; players: number; hasWorldOption: boolean }
interface Plan { worldId: string; blockers: string[]; caveats: string[]; skipped: Array<{ file: string; why: string }>; host: { present: boolean; hostSteamId?: string; newUid?: string; choices: Array<{ id: string; label: string; detail: string }> } }

export default function ImportCoopDialog({ open, onClose, id, running, onDone }: { open: boolean; onClose: () => void; id: string; running: boolean; onDone: () => void }) {
  const [worlds, setWorlds] = useState<CoopWorld[] | null>(null)
  const [pick, setPick] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setStep(0); setPlan(null); setErr(null); setPick('')
    call<{ worlds: CoopWorld[] }>('coop:list').then(r => setWorlds(r.success ? r.worlds : []))
  }, [open])

  const next = async () => {
    setBusy(true); setErr(null)
    const r = await call<{ plan: Plan }>('coop:plan', id, pick)
    setBusy(false)
    if (!r.success) { setErr(r.message || "That world can't be used."); return }
    setPlan(r.plan); setStep(1)
  }
  const go = async () => {
    setBusy(true); setErr(null)
    const r = await call('coop:import', id, pick)
    setBusy(false)
    if (r.success) { toast({ tone: 'success', title: 'The co-op world is now this server\'s world', body: 'The server loads it the next time it starts. The world it had before is kept as a snapshot.' }); onDone() } else setErr(r.message || "The world wasn't copied.")
  }

  const footer = step === 0
    ? <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!pick || running} onClick={next}>Next</Button></>
    : <><Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => setStep(0)}>Back</Button><Button variant="primary" loading={busy} disabled={running || !!plan?.blockers.length} onClick={go}>Copy it to the server</Button></>

  return (
    <Dialog open={open} onClose={onClose} title="Bring in a co-op world" icon={<Upload size={18} />} size="lg" footer={footer}>
      <div className="mb-4"><Stepper steps={[{ id: '0', label: 'Pick the world' }, { id: '1', label: 'What happens' }]} current={String(step)} /></div>
      {running && <p className="text-sm text-hub-warn mb-3 flex items-center gap-2"><Square size={14} aria-hidden />Stop the server first: it would save over the world.</p>}
      {step === 0 && (worlds === null ? <p className="text-sm text-hub-subtext">Looking...</p> : worlds.length === 0
        ? <p className="text-sm text-hub-subtext">No co-op worlds were found on this PC. They are in Palworld's own save folder once you have played a world you host (Start Game, not Join Multiplayer Game).</p>
        : (
          <>
            <label className={LABEL} htmlFor="pw-coop">World</label>
            <select id="pw-coop" className={FIELD} value={pick} onChange={e => setPick(e.target.value)}>
              <option value="">Pick a world</option>
              {worlds.map(w => <option key={w.dir} value={w.dir}>{w.worldId.slice(0, 8)}... · {w.players} player{w.players === 1 ? '' : 's'}{w.modifiedAtMs ? ` · played ${ago(w.modifiedAtMs)}` : ''}</option>)}
            </select>
            <p className={HELP}>The world is copied: your own game keeps its copy. The server's world as it is now is kept as a snapshot first.</p>
          </>
        ))}
      {step === 1 && plan && (
        <div className="space-y-4">
          {plan.blockers.length > 0 && <ErrorPanel compact title="This world can't be brought in yet" body={plan.blockers.join(' ')} />}
          <ul className="text-sm text-hub-subtext list-disc pl-5 space-y-1">{plan.caveats.map(c => <li key={c}>{c}</li>)}</ul>
          {plan.skipped.length > 0 && <p className={HELP}>Left behind: {plan.skipped.map(s => `${s.file} (${s.why})`).join('; ')}.</p>}
          {plan.host.present && (
            <div className="rounded-lg border border-hub-border p-4 space-y-3">
              <p className="text-sm font-semibold text-hub-text">The host's character</p>
              <p className="text-sm text-hub-subtext">{HOST_CHOICE_NOTE}</p>
              {plan.host.choices.map(c => (
                <div key={c.id}>
                  <p className="text-sm text-hub-text">{c.label}</p>
                  <p className={HELP}>{c.detail}</p>
                  {c.id === 'community-tool' && (
                    <div className="mt-2 rounded-md bg-hub-base p-3">
                      <p className="text-xs text-hub-warn mb-1">Third-party tools: not made, checked or supported by this app. Use them at your own risk, with the server stopped.</p>
                      {THIRD_PARTY_TOOLS.map(t => (
                        <Button key={t.url} size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => hub().shell.openExternal(t.url)}>{t.name} (third party)</Button>
                      ))}
                      {plan.host.newUid && <p className="text-xs text-hub-subtext mt-1">The host's new id on this server: <span className="font-mono">{plan.host.newUid}</span></p>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
    </Dialog>
  )
}
