// Settings > Remote hosts (docs/HEADLESS.md section 6): the headless hosts this app manages
// from here. Add one by its address, check its certificate's fingerprint against the one the
// host printed, type the pairing code. Each host opens in a window of its own; it can be
// renamed, paired again (removed on the host, or a new certificate) and removed (the host is
// told to forget this PC when it can be reached). Hidden in a browser on a headless host.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Server, Plus, ExternalLink, Pencil, Trash2, ShieldAlert, KeyRound, Loader2 } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Details, Dialog, Field, INPUT, toast } from '../ds'
import ConfirmDialog from '../components/ConfirmDialog'
import { BRAND } from '../../../shared/brand'
import { needsPairing, statusText, statusTone, type InspectResult, type RemoteHostView } from '../../../shared/remote/client'
import { checkHosts, openHost, remoteClientAvailable, useRemoteHosts } from './remoteHostsStore'

// 64 hex digits in four lines of eight pairs: easier to compare with what the host printed
export function fingerprintLines(fp: string): string[] {
  const pairs = fp.split(':')
  const out: string[] = []
  for (let i = 0; i < pairs.length; i += 8) out.push(pairs.slice(i, i + 8).join(':'))
  return out
}

function Fingerprint({ fp, tone = 'text' }: { fp: string; tone?: 'text' | 'old' }) {
  return (
    <div className={`font-mono text-[13px] leading-6 select-text rounded-lg px-3 py-2 border ${tone === 'old' ? 'text-hub-muted line-through border-hub-border bg-hub-crust/40' : 'text-hub-text border-hub-border bg-hub-crust'}`}>
      {fingerprintLines(fp).map((l, i) => <div key={i}>{l}</div>)}
    </div>
  )
}

function Note({ tone, icon, children }: { tone: 'warn' | 'danger' | 'info'; icon?: ReactNode; children: ReactNode }) {
  const c = tone === 'danger' ? 'border-hub-danger/40 bg-hub-danger/5' : tone === 'warn' ? 'border-hub-warn/40 bg-hub-warn/5' : 'border-hub-info/30 bg-hub-info/5'
  return <div className={`rounded-lg border ${c} p-3 text-sm text-hub-subtext flex gap-2`}>{icon && <span className="flex-shrink-0 mt-0.5" aria-hidden>{icon}</span>}<div className="min-w-0 space-y-1">{children}</div></div>
}

type Inspected = InspectResult & { deviceName: string }

// Adding a host, or pairing one again (repair)
function PairDialog({ open, onClose, repair }: { open: boolean; onClose: () => void; repair: RemoteHostView | null }) {
  const [step, setStep] = useState<'address' | 'pair'>('address')
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState<Inspected | null>(null)
  const [checked, setChecked] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [deviceName, setDeviceName] = useState('')
  const hosts = useRemoteHosts(s => s.hosts)

  useEffect(() => {
    if (!open) return
    setStep('address'); setAddress(repair?.origin || ''); setBusy(false); setError(''); setInfo(null); setChecked(false); setCode(''); setName(repair?.name || ''); setDeviceName('')
  }, [open, repair?.id])

  // pairing again for a host that's already listed (picked here, or found by its address)
  const target = repair || (info?.existingId ? hosts.find(h => h.id === info.existingId) || null : null)

  const inspect = async () => {
    setBusy(true); setError('')
    const r = await window.hub.remoteHosts.inspect(address).catch(e => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }))
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setInfo(r)
    const t = repair || (r.existingId ? hosts.find(h => h.id === r.existingId) : null)
    setName(t?.name || r.suggestedName)
    setDeviceName(t?.deviceName || r.deviceName)
    setChecked(false)
    setStep('pair')
  }

  const pair = async () => {
    if (!info) return
    setBusy(true); setError('')
    const r = await window.hub.remoteHosts.pair({ origin: info.origin, fingerprint: info.fingerprint, code, name, deviceName, ...(target ? { replaceId: target.id } : {}) })
      .catch(e => ({ ok: false as const, reason: 'problem' as const, error: e instanceof Error ? e.message : String(e) }))
    setBusy(false)
    if (!r.ok) {
      setError(r.error)
      // the certificate moved under us: back to the start, nothing was sent
      if (r.reason === 'cert-changed') { setStep('address'); setInfo(null) }
      return
    }
    toast({ tone: 'success', title: `Paired with ${r.host.name}`, body: 'It\'s in the sidebar under Remote hosts.', action: { label: 'Open it', onClick: () => void openHost(r.host.id) } })
    onClose()
  }

  const sameCert = !!target && !!info && target.fingerprint === info.fingerprint
  const certMoved = !!target && !!info && !!target.fingerprint && !!info.fingerprint && target.fingerprint !== info.fingerprint
  const canPair = !!info && code.trim().length >= 4 && (!info.https || checked || sameCert) && !busy

  return (
    <Dialog open={open} onClose={onClose} size="md" dismissable={!busy}
      icon={<div className="w-10 h-10 rounded-full bg-hub-accent/15 text-hub-accent flex items-center justify-center"><Server size={20} /></div>}
      title={target ? `Pair again with ${target.name}` : 'Add a remote host'}
      description={step === 'address' ? `A ${BRAND.shortName} running without a window on another computer (${BRAND.exeName} --headless).` : undefined}
      footer={step === 'address' ? (
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void inspect()} disabled={!address.trim() || busy} icon={busy ? <Loader2 size={16} className="animate-spin" /> : undefined}>{busy ? 'Looking...' : 'Next'}</Button>
        </>
      ) : (
        <>
          <Button onClick={() => { setStep('address'); setError('') }} disabled={busy}>Back</Button>
          <Button variant="primary" onClick={() => void pair()} disabled={!canPair} icon={busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}>{busy ? 'Pairing...' : 'Pair'}</Button>
        </>
      )}>
      {step === 'address' ? (
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (address.trim() && !busy) void inspect() }}>
          <Field label="Address" hint="The host prints it when it starts, like https://my-server:7979. For this computer: 127.0.0.1:7979." error={error || undefined}>
            {id => <input id={id} className={`${INPUT} font-mono`} value={address} onChange={e => setAddress(e.target.value)} placeholder="https://my-server:7979" spellCheck={false} autoComplete="off" />}
          </Field>
        </form>
      ) : info && (
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (canPair) void pair() }}>
          <p className="text-sm text-hub-subtext">Found it at <span className="font-mono text-hub-text select-text">{info.origin}</span>.</p>
          {!repair && info.existingId && target && <Note tone="info">It's already in your list as "{target.name}". Pairing again gives this PC a new key for it.</Note>}

          {info.https && info.fingerprint ? (
            <div className="space-y-2">
              {certMoved ? (
                <Note tone="danger" icon={<ShieldAlert size={16} className="text-hub-danger" />}>
                  <p className="text-hub-text font-medium">The host's certificate is different from the one you checked when pairing.</p>
                  <p>That's normal when the host made a new one (about once a year, or when its name or address changed). It's also what it looks like when someone is in between. Only go on if the new fingerprint below is exactly the one the host prints now.</p>
                </Note>
              ) : null}
              {certMoved && target?.fingerprint && <div><p className="text-xs text-hub-muted mb-1">Before</p><Fingerprint fp={target.fingerprint} tone="old" /></div>}
              <div>
                <p className="text-sm font-medium text-hub-subtext mb-1.5">{certMoved ? 'Now' : 'The host\'s certificate (SHA-256 fingerprint)'}</p>
                <Fingerprint fp={info.fingerprint} />
              </div>
              {sameCert ? (
                <p className="text-xs text-hub-muted">Same certificate as before.</p>
              ) : (
                <label className="flex items-start gap-2 text-sm text-hub-text cursor-pointer">
                  <input type="checkbox" className="mt-1 accent-hub-accent" checked={checked} onChange={e => setChecked(e.target.checked)} />
                  <span>It matches the fingerprint the host printed (when it started, or with kestrels-nest --pair). <span className="text-hub-muted">If it doesn't, stop here: someone may be in between.</span></span>
                </label>
              )}
            </div>
          ) : (
            <Note tone="info">Plain http: this works only for a host on this computer, and nothing leaves this PC.</Note>
          )}

          <Field label="Pairing code" hint="The host shows one when it starts. A new one: kestrels-nest --pair on the host." error={error || undefined}>
            {id => <input id={id} className={`${INPUT} font-mono tracking-widest uppercase`} value={code} onChange={e => setCode(e.target.value)} placeholder="ABCD-EFGH" maxLength={12} spellCheck={false} autoComplete="off" />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name in this app">
              {id => <input id={id} className={INPUT} value={name} onChange={e => setName(e.target.value)} maxLength={40} />}
            </Field>
            <Field label="This PC's name on the host">
              {id => <input id={id} className={INPUT} value={deviceName} onChange={e => setDeviceName(e.target.value)} maxLength={40} />}
            </Field>
          </div>
        </form>
      )}
    </Dialog>
  )
}

function RenameDialog({ host, onClose }: { host: RemoteHostView | null; onClose: () => void }) {
  const [name, setName] = useState('')
  useEffect(() => { setName(host?.name || '') }, [host?.id])
  const save = async () => {
    if (!host) return
    try { useRemoteHosts.getState().setHosts(await window.hub.remoteHosts.rename(host.id, name)); onClose() } catch (e) { toast({ tone: 'danger', title: 'Not renamed', body: e instanceof Error ? e.message : String(e) }) }
  }
  return (
    <Dialog open={!!host} onClose={onClose} size="sm" title="Rename host"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => void save()} disabled={!name.trim()}>Save</Button></>}>
      <form onSubmit={e => { e.preventDefault(); if (name.trim()) void save() }}>
        <Field label="Name in this app">{id => <input id={id} className={INPUT} value={name} onChange={e => setName(e.target.value)} maxLength={40} />}</Field>
      </form>
    </Dialog>
  )
}

function HostRow({ h, focused, onRepair, onRename, onRemove }: { h: RemoteHostView; focused: boolean; onRepair: () => void; onRename: () => void; onRemove: () => void }) {
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [focused])
  return (
    <li ref={ref} className={`rounded-lg border p-3 space-y-2 transition-colors ${focused ? 'border-hub-accent/60 bg-hub-accent/5' : 'border-hub-border'}`}>
      <div className="flex items-center gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-hub-text truncate">{h.name}</p>
          <p className="text-xs text-hub-muted font-mono truncate select-text">{h.origin}</p>
        </div>
        <Badge tone={statusTone(h.status)} dot>{h.open ? 'Open' : statusText(h.status)}</Badge>
        <div className="flex items-center gap-1">
          {!needsPairing(h.status) && <Button size="sm" icon={<ExternalLink size={14} />} onClick={() => void openHost(h.id)}>Open</Button>}
          <Button size="sm" variant="ghost" icon={<Pencil size={14} />} onClick={onRename} aria-label={`Rename ${h.name}`}>Rename</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={onRemove} aria-label={`Remove ${h.name}`}>Remove</Button>
        </div>
      </div>
      {h.status === 'removed' && (
        <Note tone="warn" icon={<KeyRound size={16} className="text-hub-warn" />}>
          <p>The host doesn't know this PC any more (it was removed there, or not used for 90 days). Make a new code on the host (kestrels-nest --pair) and pair again.</p>
          <Button size="sm" variant="primary" className="mt-1" onClick={onRepair}>Pair again</Button>
        </Note>
      )}
      {h.status === 'cert-changed' && (
        <Note tone="danger" icon={<ShieldAlert size={16} className="text-hub-danger" />}>
          <p className="text-hub-text font-medium">The host showed a different certificate than the one you checked.</p>
          <p>The app won't connect to it until you check the new one. That's normal when the host made a new certificate; it can also mean someone is in between. Pair again and compare the fingerprint with the one the host prints.</p>
          <Button size="sm" variant="primary" className="mt-1" onClick={onRepair}>Check and pair again</Button>
        </Note>
      )}
      {(h.status === 'problem' || h.status === 'busy') && h.message && <p className="text-xs text-hub-warn">{h.message}</p>}
      {h.status === 'busy' && !h.message && <p className="text-xs text-hub-warn">The host is making this PC wait after too many tries. Try again in a few minutes.</p>}
      {h.status === 'offline' && <p className="text-xs text-hub-muted">Not answering right now. Is it running?</p>}
    </li>
  )
}

export default function RemoteHostsSettings() {
  const { hosts, focusId, focus } = useRemoteHosts()
  const [adding, setAdding] = useState(false)
  const [repair, setRepair] = useState<RemoteHostView | null>(null)
  const [renaming, setRenaming] = useState<RemoteHostView | null>(null)
  const [removing, setRemoving] = useState<RemoteHostView | null>(null)

  useEffect(() => { void checkHosts() }, [])
  // the highlight goes after a while
  useEffect(() => { if (!focusId) return; const t = setTimeout(() => focus(null), 4000); return () => clearTimeout(t) }, [focusId])

  if (!remoteClientAvailable()) return null

  const remove = async (h: RemoteHostView) => {
    setRemoving(null)
    try {
      const r = await window.hub.remoteHosts.remove(h.id)
      toast(r.toldHost
        ? { tone: 'success', title: `${h.name} removed`, body: 'The host forgot this PC too.' }
        : { tone: 'info', title: `${h.name} removed from this app`, body: `The host couldn't be told. To remove this PC there too: kestrels-nest --revoke "${h.deviceName}" on the host.`, timeoutMs: 0 })
    } catch (e) {
      toast({ tone: 'danger', title: 'Not removed', body: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <Card id="remote-hosts" className="scroll-mt-4">
      <CardHeader icon={<Server size={18} />} title="Remote hosts"
        subtitle={`Manage a ${BRAND.shortName} that runs without a window on another computer, right from this app.`}
        actions={<Button size="sm" icon={<Plus size={14} />} onClick={() => { setRepair(null); setAdding(true) }}>Add a host</Button>} />
      {hosts.length ? (
        <ul className="space-y-2">
          {hosts.map(h => (
            <HostRow key={h.id} h={h} focused={focusId === h.id}
              onRepair={() => { setRepair(h); setAdding(true) }} onRename={() => setRenaming(h)} onRemove={() => setRemoving(h)} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-hub-subtext">Start it on the other computer with <span className="font-mono">{BRAND.exeName} --headless</span> (add <span className="font-mono">--lan</span> to reach it over the network), then add it here with the address and pairing code it shows.</p>
      )}
      <div className="mt-3">
        <Details label="How it stays safe">
          <p>Each host opens in a window of its own that can only show that host. It accepts only the certificate you checked when pairing: if the host shows another one, the app stops and asks you to check again.</p>
          <p>The key the host gives this PC is kept encrypted by {window.hub.platform.os === 'linux' ? 'your keyring' : 'Windows'} and only ever goes to that host. Plain http is only allowed for a host on this computer.</p>
        </Details>
      </div>

      <PairDialog open={adding} onClose={() => { setAdding(false); setRepair(null) }} repair={repair} />
      <RenameDialog host={renaming} onClose={() => setRenaming(null)} />
      <ConfirmDialog isOpen={!!removing} danger title={`Remove ${removing?.name || 'host'}?`}
        message="The app forgets this host and its key. If the host can be reached, it's told to forget this PC too."
        confirmLabel="Remove" onCancel={() => setRemoving(null)} onConfirm={() => removing && void remove(removing)} />
    </Card>
  )
}
