// "Play together" on WorldBox's Play tab: host your world (friends get an ordinary share code
// and join link) or join a friend's. WorldBox has no multiplayer of its own: the CoopHost mod
// (WorldBox Suite) and this app make one, so the card carries the "Our fix" badge.
// Rebuilt from WorldBox Studio's Coop page; the main side is games/worldbox/main/coop.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Users, Play, Square, RefreshCw, Loader2, LogOut, Globe, Wifi, Shield, UserX, Send, Pause, AlertTriangle, Link2, Monitor,
  CheckCircle2, Flame, ClipboardPaste, Puzzle,
} from 'lucide-react'
import type { GameNav } from '../../../../shared/games/ui'
import type { CompatFix } from '../../../../shared/games/types'
import { BRAND } from '../../../../shared/brand'
import { Badge, Button, Card, CardHeader, Details, ErrorPanel, Field, Segmented, Tabs, inputClass, toast } from '../../../../core/ui/ds'
import { OurFixBadge } from '../../../../core/ui/components/OurFix'
import { CopyRow, LinkRows } from '../../../../core/ui/game/ShareDialog'
import { LEVELS, activityWords, type GuestLevel, type PowerInfo } from '../../shared/coop/rules'
import type { Reach } from '../../shared/coop/reach'
import type { InviteAddr } from '../../shared/coop/invite'
import type { HostStatus, ChatLine, InternetMode } from '../../main/coop/host'
import type { GuestStatus } from '../../main/coop/guest'
import type { CoopSettings } from '../../main/coop/settings'
import type { PendingInvite } from '../../main/coop/index'
import { call, HELP, listen } from '../api'
import { useWb } from '../store'
import WorldView, { type OtherCursor } from './WorldView'
import { coopWorld, loadWorld, resetWorld, subscribeCoop, wireCoop } from './coopStore'

interface CoopView { host: HostStatus; guest: GuestStatus; settings: CoopSettings; pending: PendingInvite | null; mod: { installed: boolean; on: boolean } }
type Line = ChatLine

// the badge's facts: WorldBox has no multiplayer, this is ours
const COOP_FIX: CompatFix = {
  id: 'coop', capability: 'launch', platforms: ['win32', 'linux'], title: 'Co-op for WorldBox', status: 'experimental',
  explanation: "WorldBox has no multiplayer. The CoopHost mod and this app add one: guests see your world live and their god powers happen in your game.",
  changes: [], undo: 'Stop hosting.',
}

export default function CoopCard({ nav }: { nav: GameNav }) {
  const [view, setView] = useState<CoopView | null>(null)
  const [tab, setTab] = useState<'host' | 'join'>('host')
  const [lines, setLines] = useState<{ host: Line[]; guest: Line[] }>({ host: [], guest: [] })

  useEffect(() => {
    wireCoop()
    let alive = true
    // events that arrive before the first answer are kept and win over it (they are newer)
    const early: Partial<Pick<CoopView, 'host' | 'guest'>> = {}
    void call<CoopView>('coop:view').then(r => {
      if (!alive || !r.success) return
      const v = { ...r, ...early }
      setView(v)
      if (v.guest.state === 'joined' || (v.pending && !v.host.hosting)) setTab('join')
    })
    void call('coop:watch', true)
    void loadWorld('host')
    void loadWorld('guest')
    const offs = [
      listen('coop:host', (h: HostStatus) => { early.host = h; setView(s => (s ? { ...s, host: h } : s)) }),
      listen('coop:guest', (g: GuestStatus) => {
        early.guest = g
        setView(s => (s ? { ...s, guest: g } : s))
        if (g.state === 'idle') resetWorld('guest')
      }),
      listen('coop:pending', (p: PendingInvite | null) => { setView(s => (s ? { ...s, pending: p } : s)); if (p) setTab('join') }),
      listen('coop:chat', (m: { who: 'host' | 'guest'; line: Line }) => setLines(l => ({ ...l, [m.who]: [...l[m.who], m.line].slice(-200) }))),
    ]
    return () => { alive = false; offs.forEach(f => f()); void call('coop:watch', false) }
  }, [])

  if (!view) return null
  const h = view.host, g = view.guest

  return (
    <Card>
      <CardHeader icon={<Users size={20} />} title={<span className="flex items-center gap-2 flex-wrap">Play together <OurFixBadge fix={COOP_FIX} /></span>}
        subtitle="Share your world with friends, or join theirs. Guests see the world live and use god powers in it." />
      <Tabs label="Play together" value={tab} onChange={setTab} className="mb-4" tabs={[
        { id: 'host', label: 'Host my world', icon: <Globe size={15} />, badge: h.hosting ? <Badge tone="success" dot pulse>Live</Badge> : undefined },
        { id: 'join', label: 'Join a friend', icon: <Link2 size={15} />, badge: g.state === 'joined' ? <Badge tone="success" dot>Joined</Badge> : view.pending ? <Badge tone="accent">Invite</Badge> : undefined },
      ]} />
      {tab === 'host'
        ? <HostPanel view={view} setView={setView} lines={lines.host} nav={nav} />
        : <JoinPanel view={view} lines={lines.guest} />}
    </Card>
  )
}

// ── hosting ────────────────────────────────────────────────────────────────

function HostPanel({ view, setView, lines, nav }: { view: CoopView; setView: React.Dispatch<React.SetStateAction<CoopView | null>>; lines: Line[]; nav: GameNav }) {
  const h = view.host
  const o = useWb(s => s.overview)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const start = async (s: CoopSettings) => {
    setBusy(true); setProblem(null)
    const saved = await call<{ settings: CoopSettings }>('coop:settings', s)
    if (!saved.success) { setBusy(false); setProblem(saved.message || "Those choices weren't saved."); return }
    setView(v => (v ? { ...v, settings: saved.settings } : v))
    const r = await call<{ host: HostStatus }>('coop:host:start')
    setBusy(false)
    if (!r.success) { setProblem(r.message || "Hosting didn't start."); return }
    setView(v => (v ? { ...v, host: r.host } : v))
  }
  const stop = async () => { setBusy(true); await call('coop:host:stop'); setBusy(false) }

  return (
    <div className="space-y-4">
      <GameReady view={view} nav={nav} running={!!o?.running} />
      {problem && <ErrorPanel compact title="Hosting didn't start" body={problem} />}
      {h.hosting
        ? <Invite h={h} busy={busy} onStop={stop} os={o?.platform} />
        : <HostChoices view={view} busy={busy} onStart={start} />}
      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <WorldView who="host" hostName={view.settings.name || 'You'} className="h-[420px]"
          waiting={h.game === 'linked' ? 'Waiting for the world... (load a world in WorldBox)' : 'Your world shows here while WorldBox runs with CoopHost on.'} />
        <div className="space-y-4">
          <Guests h={h} />
          <ChatBox lines={lines} onSend={t => void call('coop:host:chat', t)} disabled={!h.hosting} placeholder={h.hosting ? 'Say something...' : 'Start hosting to chat'} />
        </div>
      </div>
    </div>
  )
}

// what has to be true before hosting: the mod on, the game running with it
function GameReady({ view, nav, running }: { view: CoopView; nav: GameNav; running: boolean }) {
  const h = view.host
  if (h.game === 'linked') {
    return <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle2 size={16} aria-hidden /> Connected to WorldBox{h.gameVersion ? ` (CoopHost ${h.gameVersion})` : ''}.</p>
  }
  if (!view.mod.installed || !view.mod.on) {
    return (
      <div className="rounded-xl border border-hub-warn/30 bg-hub-warn/5 p-4 flex items-start gap-3">
        <Puzzle size={18} className="text-hub-warn flex-shrink-0 mt-0.5" aria-hidden />
        <div className="space-y-2">
          <p className="text-sm text-hub-text">{view.mod.installed ? 'Turn on the CoopHost mod first.' : 'Co-op needs the CoopHost mod, part of the WorldBox Suite.'}</p>
          <p className="text-xs text-hub-subtext">{view.mod.installed ? 'It is installed but switched off.' : 'Install it on the Mods tab.'} Only you need it: your friends don't need any mods.</p>
          <Button size="sm" icon={<Puzzle size={14} />} onClick={() => nav.openTab('mods')}>Go to Mods</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="rounded-xl border border-hub-warn/30 bg-hub-warn/5 p-4 flex items-start gap-3">
      <AlertTriangle size={18} className="text-hub-warn flex-shrink-0 mt-0.5" aria-hidden />
      <p className="text-sm text-hub-text">{running
        ? "WorldBox is running but CoopHost isn't answering. If you turned it on after starting the game, restart WorldBox."
        : 'Start WorldBox (Play, above) to host: your friends see and change the world in your game.'}</p>
    </div>
  )
}

function HostChoices({ view, busy, onStart }: { view: CoopView; busy: boolean; onStart: (s: CoopSettings) => void }) {
  const [s, setS] = useState<CoopSettings>(view.settings)
  const set = <K extends keyof CoopSettings>(k: K, v: CoopSettings[K]) => setS(x => ({ ...x, [k]: v }))
  const [port, setPort] = useState(String(view.settings.port))
  const linked = view.host.game === 'linked'
  const internetOptions: { id: InternetMode; label: string }[] = [
    { id: 'off', label: 'Off' },
    { id: 'upnp', label: 'Ask my router' },
    { id: 'address', label: 'My own address' },
  ]
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your name" hint="What your friends see.">
          {id => <input id={id} className={inputClass('h-10')} value={s.name} maxLength={24} placeholder="Host" onChange={e => set('name', e.target.value)} />}
        </Field>
        <Field label="Who can join">
          <Segmented<Reach> label="Who can join" value={s.reach === 'all' ? 'lan' : s.reach} onChange={v => set('reach', v)} options={[
            { id: 'lan', label: 'My home network', icon: <Wifi size={15} /> },
            { id: 'pc', label: 'Only this PC', icon: <Monitor size={15} /> },
          ]} />
        </Field>
      </div>
      <Field label="New guests may">
        <Segmented<GuestLevel> label="New guests may" value={s.level} onChange={v => set('level', v)}
          options={LEVELS.map(l => ({ id: l.id, label: l.label, description: l.about }))} />
      </Field>
      <Field label="Friends outside your home" hint={s.internet === 'off'
        ? 'Friends on your Wi-Fi or on Tailscale can join without this.'
        : s.internet === 'upnp'
          ? 'Asks your router to open the port while you host (UPnP), and closes it again when you stop.'
          : 'A playit.gg tunnel to this PC (TCP, local port below) or a port you forwarded yourself. It goes into the invite as it is.'}>
        <div className="space-y-2">
          <Segmented<InternetMode> label="Friends outside your home" value={s.internet} onChange={v => set('internet', v)} options={internetOptions} />
          {s.internet === 'address' && (
            <input aria-label="Address friends use from the internet" className={inputClass('h-10 font-mono text-sm')} placeholder="name.example.gg:12345" value={s.publicAddress} maxLength={270}
              onChange={e => set('publicAddress', e.target.value)} />
          )}
          {s.internet === 'upnp' && s.reach === 'pc' && <p className="text-xs text-hub-warn">"Only this PC" keeps everyone outside out, so the router can't help. Pick "My home network".</p>}
        </div>
      </Field>
      <Details label="More choices">
        <div className="space-y-3 pt-2">
          <Field label="Port" hint={`The TCP port this app listens on while you host (${s.reach === 'pc' ? 'on this PC only' : 'on your home network'}). 27780 unless something else uses it.`}>
            {id => <div className="w-32"><input id={id} className={inputClass('h-10 font-mono')} inputMode="numeric" value={port} onChange={e => { const t = e.target.value.replace(/\D/g, '').slice(0, 5); setPort(t); set('port', Number(t) || 0) }} /></div>}
          </Field>
          <label className="flex items-start gap-3 text-sm text-hub-text cursor-pointer min-h-[40px]">
            <input type="checkbox" className="w-4 h-4 mt-0.5 accent-[#cba6f7]" checked={s.reach === 'all'} onChange={e => set('reach', e.target.checked ? 'all' : 'lan')} />
            <span>
              Listen on every network adapter
              <span className="block text-xs text-hub-subtext mt-0.5">For a VPN like ZeroTier or Hamachi that the app doesn't count as your home network. Anyone who can reach this PC on any network can then knock (they still need the code).</span>
            </span>
          </label>
        </div>
      </Details>
      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="primary" icon={<Play size={16} />} loading={busy} disabled={!linked || (s.internet === 'upnp' && s.reach === 'pc')} onClick={() => onStart(s)}>Start hosting</Button>
        {!linked && <span className="text-xs text-hub-subtext">Start WorldBox with CoopHost on first.</span>}
      </div>
    </div>
  )
}

const KIND_LABEL: Record<InviteAddr['kind'], string> = { internet: 'Internet', tailscale: 'Tailscale', lan: 'Home network', pc: 'This PC only' }
const KIND_ICON: Record<InviteAddr['kind'], JSX.Element> = { internet: <Globe size={13} />, tailscale: <Shield size={13} />, lan: <Wifi size={13} />, pc: <Monitor size={13} /> }

function Invite({ h, busy, onStop, os }: { h: HostStatus; busy: boolean; onStop: () => void; os?: string }) {
  const [shown, setShown] = useState(false)
  const kinds = [...new Set(h.addrs.map(a => a.kind))]
  return (
    <div className="rounded-xl border border-hub-accent/30 bg-hub-accent/5 p-4 space-y-4">
      <div className="flex items-start gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-hub-text">Send this to your friends</p>
          <p className="text-sm text-hub-subtext">They paste it into "Join a friend" in {BRAND.name} (or click the link). Hidden on screen, for streaming; Copy still works.</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" icon={<RefreshCw size={14} />} onClick={() => void call('coop:host:newCode')} title="The old code stops working; guests already in stay">New code</Button>
          <Button size="sm" variant="danger" icon={<Square size={14} />} loading={busy} onClick={onStop}>Stop hosting</Button>
        </div>
      </div>
      {h.code
        ? <div className="space-y-3">
            <CopyRow label="Invite code" value={h.code} masked={!shown} onReveal={setShown} />
            <LinkRows code={h.code} masked={!shown} />
          </div>
        : <p className="text-sm text-hub-subtext flex items-center gap-2"><Loader2 size={14} className="animate-spin motion-reduce:animate-none" /> Making the code...</p>}
      <div className="flex flex-wrap gap-2 items-center">
        <span className="text-xs text-hub-subtext">Friends can reach you:</span>
        {kinds.map(k => <Badge key={k} tone={k === 'internet' ? 'info' : 'neutral'} icon={KIND_ICON[k]}>{KIND_LABEL[k]}</Badge>)}
        {h.internet.mode === 'upnp' && h.internet.state === 'working' && <span className="text-xs text-hub-subtext flex items-center gap-1"><Loader2 size={12} className="animate-spin motion-reduce:animate-none" /> asking the router...</span>}
      </div>
      {h.noNetwork && <p className="text-xs text-hub-warn">This PC isn't on a home network right now, so only programs on this PC can join.</p>}
      {h.internet.state === 'failed' && <p className="text-xs text-hub-warn">Over the internet: {h.internet.detail} Friends at home or on Tailscale can still join.</p>}
      {os === 'win32' && h.reach !== 'pc' && <FirewallRow />}
    </div>
  )
}

// Windows Firewall: the core's one rule per game lets this app in on the co-op port
function FirewallRow() {
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean; readable: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { (window.hub as any).firewall.status('worldbox').then((r: any) => r?.success && setFw(r)).catch(() => undefined) }, [])
  if (!fw?.supported || !fw.readable) return null
  if (fw.upToDate) return <p className="text-xs text-hub-success flex items-center gap-1.5"><CheckCircle2 size={14} aria-hidden /> Windows Firewall lets friends in.</p>
  const allow = async () => {
    setBusy(true)
    const r = await (window.hub as any).firewall.allow('worldbox')
    setBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets friends in' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <p className="text-xs text-hub-subtext">Windows Firewall may stop friends from reaching you. One admin prompt fixes it.</p>
      <Button size="sm" icon={<Flame size={14} />} loading={busy} onClick={allow}>Let friends through</Button>
    </div>
  )
}

function Guests({ h }: { h: HostStatus }) {
  return (
    <section className="rounded-xl border border-hub-border p-4">
      <p className="text-sm font-medium text-hub-text flex items-center gap-2 mb-2"><Users size={15} className="text-hub-accent" aria-hidden /> Guests <span className="text-hub-muted font-normal">{h.guests.length} of 8</span></p>
      {h.guests.length === 0 && <p className="text-xs text-hub-subtext">{h.hosting ? 'Nobody yet. Send your invite.' : 'Start hosting to let friends in.'}</p>}
      <ul className="space-y-2">
        {h.guests.map(g => (
          <li key={g.id} className="flex items-center gap-2 text-sm">
            <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: g.color }} aria-hidden />
            <span className="flex-1 min-w-0 truncate text-hub-text" title={g.addr}>{g.name}</span>
            <div className="w-28 flex-none">
              <select aria-label={`What ${g.name} may do`} className={inputClass('h-8 px-2 text-xs')} value={g.level}
                onChange={e => void call('coop:host:setLevel', g.id, e.target.value)}>
                {LEVELS.map(l => <option key={l.id} value={l.id} title={l.about}>{l.label}</option>)}
              </select>
            </div>
            <Button size="sm" variant="ghost" aria-label={`Remove ${g.name}`} title={`Remove ${g.name}`} icon={<UserX size={14} />} onClick={() => void call('coop:host:kick', g.id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}

// ── joining ────────────────────────────────────────────────────────────────

function JoinPanel({ view, lines }: { view: CoopView; lines: Line[] }) {
  const g = view.guest
  const [code, setCode] = useState(view.pending?.code ?? '')
  const [name, setName] = useState(view.settings.name)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { if (view.pending) setCode(view.pending.code) }, [view.pending?.code])

  if (g.state === 'joined') return <GuestPlay g={g} lines={lines} />

  const join = async () => {
    setBusy(true); setProblem(null)
    const r = await call<{ guest: GuestStatus }>('coop:guest:join', code, name)
    setBusy(false)
    if (!r.success) setProblem(r.message || "Couldn't join.")
  }
  const paste = async () => { const t = await navigator.clipboard.readText().catch(() => ''); if (t) setCode(t.trim()) }
  const connecting = busy || g.state === 'connecting'

  return (
    <div className="space-y-4 max-w-2xl">
      {view.pending && (
        <p className="text-sm text-hub-text rounded-lg bg-hub-accent/10 border border-hub-accent/30 px-3 py-2">
          {view.pending.host} invited you{view.pending.world ? ` to "${view.pending.world}"` : ''}. Pick your name and join.
        </p>
      )}
      {g.state === 'left' && g.message && !problem && <p className="text-sm text-hub-warn">{g.message}</p>}
      {problem && <ErrorPanel compact title="Couldn't join" body={problem} />}
      <Field label="Your friend's invite" hint={`It starts with ${BRAND.shareCodePrefix}. A join link works too.`}>
        {id => (
          <div className="space-y-2">
            <textarea id={id} spellCheck={false} className={inputClass('h-20 py-2 font-mono text-xs resize-none')} placeholder="Paste it here" value={code} onChange={e => setCode(e.target.value)} />
            <Button size="sm" icon={<ClipboardPaste size={14} />} onClick={paste}>Paste</Button>
          </div>
        )}
      </Field>
      <Field label="Your name" hint="What the host and other guests see.">
        {id => <div className="w-64"><input id={id} className={inputClass('h-10')} value={name} maxLength={24} placeholder="Guest" onChange={e => setName(e.target.value)} /></div>}
      </Field>
      <div className="flex items-center gap-3">
        <Button variant="primary" icon={<Users size={16} />} loading={connecting} disabled={!code.trim()} onClick={join}>Join</Button>
        {connecting && <span className="text-xs text-hub-subtext">Finding {view.pending?.host || 'the host'}...</span>}
      </div>
      <p className={HELP}>You don't need their mods or their world, or WorldBox running: you see their world here and your powers happen in their game. The connection is encrypted and only works with their latest code.</p>
    </div>
  )
}

function GuestPlay({ g, lines }: { g: GuestStatus; lines: Line[] }) {
  const version = useSyncExternalStore(subscribeCoop, () => coopWorld('guest').version)
  const catalog = coopWorld('guest').catalog
  const state = coopWorld('guest').state as { year?: number; paused?: boolean; population?: number; name?: string } | null
  const level = g.you?.level ?? 'watch'
  const [tabId, setTabId] = useState<string | null>(null)
  const [power, setPower] = useState<PowerInfo | null>(null)
  const [size, setSize] = useState(3)
  const [cursors, setCursors] = useState<OtherCursor[]>([])
  const [note, setNote] = useState<string | null>(null)
  const noteTimer = useRef<number>()

  useEffect(() => {
    const offs = [
      listen('coop:cursors', (m: { list: OtherCursor[] }) => setCursors(m.list)),
      listen('coop:ack', (a: { ok: boolean; error?: string }) => {
        if (a.ok || !a.error || a.error === 'slow down') return
        setNote(a.error)
        window.clearTimeout(noteTimer.current)
        noteTimer.current = window.setTimeout(() => setNote(null), 3000)
      }),
    ]
    return () => offs.forEach(f => f())
  }, [])

  const tabs = catalog?.tabs ?? []
  const tab = tabs.find(t => t.id === tabId) ?? tabs[0]
  const allowed = (p: PowerInfo) => level === 'all' || (level === 'build' && !p.harm)
  const brushes = useMemo(() => (catalog?.brushes?.length ? catalog.brushes : [1, 2, 3, 5, 8, 12]), [catalog])
  const usable = power && allowed(power) ? power : null
  const send = (channel: string, ...args: unknown[]) => { void call(channel, ...args).catch(() => undefined) }

  return (
    <div className="space-y-3" data-version={version}>
      <div className="flex items-center gap-3 flex-wrap text-sm">
        <span className="font-semibold text-hub-text">{g.world?.name || state?.name || 'World'}</span>
        <span className="text-hub-subtext">hosted by {g.host}</span>
        {state?.year != null && <span className="text-hub-subtext tabular-nums">year {state.year}</span>}
        {state?.population != null && <span className="text-hub-subtext tabular-nums">{state.population.toLocaleString()} alive</span>}
        {state?.paused && <Badge tone="warn">Paused</Badge>}
        <span className="flex items-center gap-1.5 text-xs text-hub-subtext"><span className="w-2 h-2 rounded-full" style={{ background: g.you?.color }} aria-hidden /> you: {g.you?.name} · {LEVELS.find(l => l.id === level)?.label}</span>
        <span className="flex-1" />
        {level === 'all' && <Button size="sm" variant="ghost" icon={<Pause size={14} />} onClick={() => send('coop:guest:pause', !state?.paused)}>{state?.paused ? 'Resume' : 'Pause'}</Button>}
        <Button size="sm" icon={<LogOut size={14} />} onClick={() => void call('coop:guest:leave')}>Leave</Button>
      </div>

      <div className="grid gap-3 xl:grid-cols-[1fr_300px]">
        <div className="space-y-2">
          <div className="relative">
            <WorldView who="guest" hostName={g.host} className="h-[520px]" tool={usable ? { power: usable, size } : null} cursors={cursors}
              onAct={(x, y, first) => { if (usable) send('coop:guest:act', usable.id, x, y, size, first) }} onCursor={(x, y) => send('coop:guest:cursor', x, y)} />
            {note && <div role="status" className="absolute top-2 left-1/2 -translate-x-1/2 rounded-lg border border-hub-warn/30 bg-hub-crust px-3 py-1.5 text-xs text-hub-warn">{note}</div>}
          </div>
          <p className="text-xs text-hub-subtext">Scroll to zoom. Drag with the right mouse button to move{usable ? `; left-click${usable.hold ? ' or drag' : ''} to use ${usable.name}` : '; pick a power to use it'}.</p>
        </div>

        <div className="space-y-3">
          <section className="rounded-xl border border-hub-border p-3">
            {level === 'watch' && <p className="text-xs text-hub-subtext mb-2">The host has you watching. They can let you use powers.</p>}
            <div className="flex flex-wrap gap-1 mb-2" role="tablist" aria-label="Power groups">
              {tabs.map(t => (
                <button key={t.id} role="tab" aria-selected={t === tab} onClick={() => setTabId(t.id)}
                  className={`h-8 px-2 rounded-md text-xs ${t === tab ? 'bg-hub-accent/15 text-hub-accent' : 'text-hub-subtext hover:bg-hub-surface hover:text-hub-text'}`}>{t.name}</button>
              ))}
            </div>
            <div className="grid grid-cols-6 gap-1 max-h-64 overflow-y-auto pr-1">
              {tab?.powers.map(p => {
                const ok = allowed(p)
                const on = power?.id === p.id
                return (
                  <button key={p.id} title={`${p.name}${p.harm ? ' (harmful)' : ''}${ok ? '' : ': not allowed for you'}`} aria-label={p.name} aria-pressed={on} disabled={!ok}
                    onClick={() => setPower(on ? null : p)}
                    className={`relative aspect-square rounded-md border flex items-center justify-center ${on ? 'border-hub-accent bg-hub-accent/15' : 'border-hub-border bg-hub-crust hover:border-hub-surface2'} disabled:opacity-30`}>
                    {p.icon ? <img src={`data:image/png;base64,${p.icon}`} alt="" className="w-7 h-7 [image-rendering:pixelated]" /> : <span className="text-[9px] leading-tight text-center px-0.5 text-hub-text">{p.name}</span>}
                    {p.harm && <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-hub-danger" aria-hidden />}
                  </button>
                )
              })}
              {!tabs.length && <p className="col-span-6 text-xs text-hub-subtext">The host's powers show here once their world is loaded.</p>}
            </div>
            {usable && (
              <div className="mt-3 text-xs">
                <div className="text-hub-text font-medium">{usable.name}</div>
                {usable.sizes && (
                  <label className="flex items-center gap-2 mt-1 text-hub-subtext">Brush
                    <input type="range" min={0} max={brushes.length - 1} value={Math.max(0, brushes.indexOf(size))} onChange={e => setSize(brushes[Number(e.target.value)])} className="flex-1 accent-[#cba6f7]" />
                    <span className="tabular-nums w-5 text-right">{size}</span>
                  </label>
                )}
              </div>
            )}
          </section>
          <ChatBox lines={lines} onSend={t => void call('coop:guest:chat', t)} placeholder="Say something..." />
        </div>
      </div>
    </div>
  )
}

// ── chat ───────────────────────────────────────────────────────────────────

function ChatBox({ lines, onSend, disabled, placeholder }: { lines: Line[]; onSend: (t: string) => void; disabled?: boolean; placeholder: string }) {
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [lines.length])
  const send = () => { const t = text.trim(); if (t) { onSend(t); setText('') } }
  return (
    <section className="rounded-xl border border-hub-border p-3 flex flex-col h-64">
      <p className="text-sm font-medium text-hub-text mb-2">Chat and what guests did</p>
      <div className="flex-1 overflow-y-auto space-y-1 text-xs pr-1" aria-live="polite">
        {lines.length === 0 && <p className="text-hub-subtext">Nothing yet.</p>}
        {lines.map((l, i) => (
          <div key={i} className={l.system || l.activity ? 'text-hub-subtext' : 'text-hub-text'}>
            {l.from && <span className="font-semibold" style={{ color: l.color }}>{l.from}{l.activity ? '' : ':'} </span>}
            {l.activity ? <span>{activityWords(l)}</span> : l.text}
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="flex gap-1 mt-2">
        <input aria-label="Chat message" className={inputClass('h-8 flex-1 text-xs')} placeholder={placeholder} value={text} disabled={disabled} maxLength={300}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') send() }} />
        <Button size="sm" variant="ghost" aria-label="Send" icon={<Send size={14} />} onClick={send} disabled={disabled} />
      </div>
    </section>
  )
}
