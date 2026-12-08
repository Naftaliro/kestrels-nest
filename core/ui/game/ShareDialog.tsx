// "Share my setup": one code (and a join link) with the game, mods, client-safe configs and the
// server address. Making a code asks the game (its ShareProvider). Using a code is the Join
// dialog's job; this one links there.

import { useEffect, useState } from 'react'
import { Copy, Check, Share2, Plus, Link2, Eye, EyeOff, Package } from 'lucide-react'
import type { GameDescriptor } from '../../../shared/games/types'
import { joinLink, webJoinLink } from '../../../shared/links'
import { useShell } from '../store'
import { Button, Dialog, EmptyState, ErrorPanel } from '../ds'

export default function ShareDialog({ game, onClose, onCreateServer, onOpenMods }: { game: GameDescriptor; onClose: () => void; onCreateServer?: () => void; onOpenMods?: () => void }) {
  const { openJoin } = useShell()
  return (
    <Dialog open onClose={onClose} size="md" title="Share my setup"
      icon={<div className="w-10 h-10 rounded-full bg-hub-accent/15 text-hub-accent flex items-center justify-center"><Share2 size={20} /></div>}
      description={game.capabilities.includes('server') ? "Friends paste the code (or click the link) and get the same mods and your server's address." : "Friends paste the code (or click the link) and get exactly the same mods as you."}>
      <MakeCode game={game} onCreateServer={onCreateServer} onOpenMods={onOpenMods} />
      <p className="text-sm text-hub-subtext mt-5 pt-4 border-t border-hub-border">
        Got a code from a friend instead?{' '}
        <button className="text-hub-accent hover:underline underline-offset-2 font-medium" onClick={() => { onClose(); openJoin() }}>Join a friend</button>
      </p>
    </Dialog>
  )
}

// The links under a code: the website's link first when there is one (Discord and other chats
// make https links clickable, not <protocol>:// ones), then the link that opens the app directly.
// Exported for games that make codes of their own (WorldBox co-op invites); `masked` hides
// them on screen (the copy buttons still work), for a code that lets people in
export function LinkRows({ code, masked = false }: { code: string; masked?: boolean }) {
  const web = webJoinLink(code)
  return web
    ? <>
        <CopyRow label="Or a link for Discord and chats" value={web} masked={masked} />
        <CopyRow label="Or a link that opens the app" value={joinLink(code)} masked={masked} />
      </>
    : <CopyRow label="Or a link to click" value={joinLink(code)} masked={masked} />
}

export function CopyRow({ label, value, mono = true, masked = false, onReveal }: { label: string; value: string; mono?: boolean; masked?: boolean; onReveal?: (shown: boolean) => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-hub-text">{label}</p>
      <div className="flex gap-2">
        <input readOnly value={masked ? '•'.repeat(Math.min(40, value.length)) : value} aria-label={label} onFocus={e => { if (!masked) e.currentTarget.select() }}
          className={`input h-10 flex-1 min-w-0 select-text ${mono ? 'font-mono text-xs' : ''}`} />
        {onReveal && (
          <Button icon={masked ? <Eye size={16} /> : <EyeOff size={16} />} onClick={() => onReveal(masked)} aria-label={masked ? 'Show it' : 'Hide it'}>
            {masked ? 'Show' : 'Hide'}
          </Button>
        )}
        <Button icon={copied ? <Check size={16} /> : <Copy size={16} />}
          onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000) }}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  )
}

function MakeCode({ game, onCreateServer, onOpenMods }: { game: GameDescriptor; onCreateServer?: () => void; onOpenMods?: () => void }) {
  // games hosted from inside the game (a lobby): the code is a mod profile
  if (!game.capabilities.includes('server')) return <MakeProfileCode game={game} onOpenMods={onOpenMods} />
  return <MakeServerCode game={game} onCreateServer={onCreateServer} />
}

function CodeResult({ result }: { result: { code: string; summary: string[] } }) {
  return (
    <div className="space-y-4 fade-in">
      <CopyRow label="Code to paste" value={result.code} />
      <LinkRows code={result.code} />
      <div>
        <p className="text-sm text-hub-subtext mb-1">It gives your friends:</p>
        <ul className="text-sm text-hub-text list-disc pl-5 space-y-0.5">{result.summary.map(l => <li key={l}>{l}</li>)}</ul>
      </div>
    </div>
  )
}

function MakeProfileCode({ game, onOpenMods }: { game: GameDescriptor; onOpenMods?: () => void }) {
  const [profiles, setProfiles] = useState<Array<{ id: string; name: string; mods: number }> | null>(null)
  const [profileId, setProfileId] = useState('')
  const [result, setResult] = useState<{ code: string; summary: string[] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.hub.profiles.list(game.id).then((r: { success: boolean; active?: string; profiles?: Array<{ id: string; name: string; mods: number; vanilla?: boolean }> }) => {
      const list = r.success ? (r.profiles || []).filter(p => !p.vanilla) : []
      setProfiles(list)
      setProfileId(list.some(p => p.id === r.active) ? r.active! : list[0]?.id || '')
    }).catch(() => setProfiles([]))
  }, [game.id])

  const make = async () => {
    setError(''); setResult(null); setBusy(true)
    const r = await window.hub.share.export(game.id, { profileId })
    setBusy(false)
    if (!r.success) { setError(r.message || "Couldn't make a code."); return }
    setResult({ code: r.code, summary: r.summary })
  }

  if (profiles && !profiles.length) {
    return <EmptyState compact icon={<Share2 size={22} />} title="Make a mod profile first"
      body={`A code shares the mods everyone in your ${game.shortName || game.name} lobby needs. Add some on the Mods tab, then come back.`}
      action={onOpenMods ? { label: 'Open Mods', icon: <Package size={16} />, onClick: onOpenMods } : undefined} />
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-hub-subtext">Everyone in the lobby needs the same mods. Friends who use the code get these mods at the exact same versions, with the settings that matter, as a new profile ready to play.</p>
      <label className="space-y-1.5 block">
        <span className="block text-sm font-medium text-hub-text">Which mod profile</span>
        <select className="input h-10" value={profileId} onChange={e => setProfileId(e.target.value)}>
          {profiles?.map(p => <option key={p.id} value={p.id}>{p.name} ({p.mods} mod{p.mods === 1 ? '' : 's'})</option>)}
        </select>
      </label>
      <Button variant="primary" onClick={make} disabled={!profileId} loading={busy} icon={<Link2 size={16} />}>Make the code</Button>
      {error && <ErrorPanel compact title="Couldn't make a code" body={error} onRetry={make} />}
      {result && <CodeResult result={result} />}
    </div>
  )
}

function MakeServerCode({ game, onCreateServer }: { game: GameDescriptor; onCreateServer?: () => void }) {
  const [servers, setServers] = useState<Array<{ id: string; name: string }> | null>(null)
  const [profileId, setProfileId] = useState('')
  const [address, setAddress] = useState('')
  // what's saved for the server, so only a change is saved again
  const [savedAddress, setSavedAddress] = useState('')
  const [suggested, setSuggested] = useState(false)
  const [includePassword, setIncludePassword] = useState(false)
  const [result, setResult] = useState<{ code: string; summary: string[] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.hub.servers.list(game.id).then((r: { success: boolean; servers?: Array<{ id: string; name: string }> }) => {
      const list = r.success ? r.servers || [] : []
      setServers(list)
      setProfileId(list[0]?.id || '')
    }).catch(() => setServers([]))
  }, [game.id])

  // the address saved for this server (a tunnel's, a domain), or the router's when the app
  // opened the server's ports there
  useEffect(() => {
    if (!profileId) return
    let alive = true
    window.hub.joinAddress.get(game.id, profileId).then((r: { success: boolean; saved?: string; suggested?: string }) => {
      if (!alive || !r.success) return
      setSavedAddress(r.saved || '')
      setAddress(r.saved || r.suggested || '')
      setSuggested(!r.saved && !!r.suggested)
    }).catch(() => undefined)
    return () => { alive = false }
  }, [game.id, profileId])

  const make = async () => {
    setError(''); setResult(null); setBusy(true)
    // what the host typed is kept for next time; the router's address isn't (a home IP changes)
    if (!suggested && address.trim() !== savedAddress) {
      const saved = await window.hub.joinAddress.set(game.id, profileId, address)
      if (!saved.success) { setBusy(false); setError(saved.message || "That address wasn't saved."); return }
      setSavedAddress(saved.address); setSuggested(false)
    }
    const r = await window.hub.share.export(game.id, { profileId, address, includePassword })
    setBusy(false)
    if (!r.success) { setError(r.message || "Couldn't make a code."); return }
    setResult({ code: r.code, summary: r.summary })
  }

  if (servers && !servers.length) {
    return (
      <EmptyState compact icon={<Share2 size={22} />} title="Make a server first"
        body="A code shares a server's mods and address, so there has to be a server to share."
        action={onCreateServer ? { label: 'Create a server', icon: <Plus size={16} />, onClick: onCreateServer } : undefined} />
    )
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="block text-sm font-medium text-hub-text">Which server</span>
          <select className="input h-10" value={profileId} onChange={e => setProfileId(e.target.value)}>
            {servers?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className="block text-sm font-medium text-hub-text">Address friends join <span className="text-hub-muted font-normal">(optional)</span></span>
          <input className="input h-10" placeholder="Your public or playit.gg address" value={address} onChange={e => { setAddress(e.target.value); setSuggested(false) }} />
        </label>
      </div>
      <p className="text-xs text-hub-muted -mt-2">
        {suggested ? "Filled in from your router, which forwards this server's ports." : "A tunnel's address (like name.ply.gg:41234) goes in whole, port included. It's remembered for this server."}
      </p>
      <label className="flex items-center gap-3 min-h-[40px] text-sm text-hub-text cursor-pointer">
        <input type="checkbox" className="w-4 h-4 accent-[#cba6f7]" checked={includePassword} onChange={e => setIncludePassword(e.target.checked)} />
        Put the server password in the code
      </label>
      <Button variant="primary" onClick={make} disabled={!profileId} loading={busy} icon={<Link2 size={16} />}>Make the code</Button>
      {error && <ErrorPanel compact title="Couldn't make a code" body={error} onRetry={make} />}
      {result && (
        <div className="space-y-4 fade-in">
          <CopyRow label="Code to paste" value={result.code} />
          <LinkRows code={result.code} />
          <div>
            <p className="text-sm text-hub-subtext mb-1">It gives your friends:</p>
            <ul className="text-sm text-hub-text list-disc pl-5 space-y-0.5">{result.summary.map(l => <li key={l}>{l}</li>)}</ul>
          </div>
        </div>
      )}
    </div>
  )
}
