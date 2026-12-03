// "Share my setup" and "Use a code": one code with the game, mods, client-safe configs and
// the server address. Making a code asks the game (its ShareProvider); using one shows the
// game's preview first and only imports after a click.

import { useEffect, useState } from 'react'
import { X, Copy, Check, ClipboardPaste } from 'lucide-react'
import type { GameDescriptor } from '../../../shared/games/types'
import { useShell } from '../store'

export default function ShareDialog({ game, onClose }: { game: GameDescriptor; onClose: () => void }) {
  const [mode, setMode] = useState<'make' | 'use'>('make')
  return (
    <div className="fixed inset-0 z-50 bg-hub-crust/80 flex items-center justify-center p-6" onClick={onClose}>
      <div className="card w-full max-w-xl p-5 space-y-4 bg-hub-base" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3">
          <h2 className="text-base font-semibold text-hub-text flex-1">Share codes</h2>
          <button className="btn-ghost p-1" onClick={onClose}><X size={14} /></button>
        </div>
        <div className="flex gap-1 text-sm">
          <button onClick={() => setMode('make')} className={`px-3 py-1 rounded-md ${mode === 'make' ? 'bg-hub-accent/15 text-hub-accent' : 'text-hub-subtext hover:bg-hub-card'}`}>Share my setup</button>
          <button onClick={() => setMode('use')} className={`px-3 py-1 rounded-md ${mode === 'use' ? 'bg-hub-accent/15 text-hub-accent' : 'text-hub-subtext hover:bg-hub-card'}`}>Use a code</button>
        </div>
        {mode === 'make' ? <MakeCode game={game} /> : <UseCode onDone={onClose} />}
      </div>
    </div>
  )
}

function MakeCode({ game }: { game: GameDescriptor }) {
  const [servers, setServers] = useState<Array<{ id: string; name: string }> | null>(null)
  const [profileId, setProfileId] = useState('')
  const [address, setAddress] = useState('')
  const [includePassword, setIncludePassword] = useState(false)
  const [result, setResult] = useState<{ code: string; summary: string[] } | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    window.hub.servers.list(game.id).then((r: { success: boolean; servers?: Array<{ id: string; name: string }> }) => {
      const list = r.success ? r.servers || [] : []
      setServers(list)
      setProfileId(list[0]?.id || '')
    })
  }, [game.id])

  const make = async () => {
    setError(''); setResult(null)
    const r = await window.hub.share.export(game.id, { profileId, address, includePassword })
    if (!r.success) { setError(r.message || "Couldn't make a code."); return }
    setResult({ code: r.code, summary: r.summary })
  }

  if (servers && !servers.length) return <p className="text-sm text-hub-subtext">Make a server first: a code shares a server's mods and address.</p>
  return (
    <div className="space-y-3 text-sm">
      <label className="flex items-center gap-2 text-hub-subtext">Server
        <select className="input py-1 flex-1" value={profileId} onChange={e => setProfileId(e.target.value)}>
          {servers?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-hub-subtext">Address friends join
        <input className="input py-1 flex-1" placeholder="Your public address or playit.gg address" value={address} onChange={e => setAddress(e.target.value)} />
      </label>
      <label className="flex items-center gap-2 text-hub-subtext">
        <input type="checkbox" checked={includePassword} onChange={e => setIncludePassword(e.target.checked)} /> Put the server password in the code
      </label>
      <button className="btn-primary" onClick={make} disabled={!profileId}>Make the code</button>
      {error && <p className="text-hub-red">{error}</p>}
      {result && (
        <div className="space-y-2">
          <textarea readOnly className="w-full h-24 p-2 font-mono text-xs bg-hub-crust border border-hub-border rounded-md text-hub-text select-text" value={result.code} />
          <button className="btn-outline text-xs" onClick={async () => { await navigator.clipboard.writeText(result.code); setCopied(true); setTimeout(() => setCopied(false), 2000) }}>
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
          </button>
          <ul className="text-xs text-hub-muted list-disc pl-5">{result.summary.map(l => <li key={l}>{l}</li>)}</ul>
        </div>
      )}
    </div>
  )
}

function UseCode({ onDone }: { onDone: () => void }) {
  const { openGame } = useShell()
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<{ gameId: string; gameName: string; lines: string[] } | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const check = async (text: string) => {
    setCode(text); setPreview(null); setMessage(null)
    if (!text.trim()) return
    const r = await window.hub.share.preview(text.trim())
    if (!r.success) setMessage({ ok: false, text: r.message })
    else setPreview(r)
  }

  const use = async () => {
    const r = await window.hub.share.import(code.trim())
    setMessage({ ok: r.success, text: r.message || (r.success ? 'Done.' : "Couldn't use it.") })
    if (r.success && r.gameId) setTimeout(() => { openGame(r.gameId, 'launch'); onDone() }, 1200)
  }

  return (
    <div className="space-y-3 text-sm">
      <textarea className="w-full h-24 p-2 font-mono text-xs bg-hub-crust border border-hub-border rounded-md text-hub-text select-text outline-none focus:border-hub-accent"
        placeholder="Paste a code (it starts with GH1.)" value={code} onChange={e => void check(e.target.value)} />
      <button className="btn-ghost text-xs" onClick={async () => check(await navigator.clipboard.readText())}><ClipboardPaste size={12} /> Paste</button>
      {preview && (
        <div className="space-y-2">
          <p className="text-hub-text">A code for <b>{preview.gameName}</b>:</p>
          <ul className="text-xs text-hub-subtext list-disc pl-5">{preview.lines.map(l => <li key={l}>{l}</li>)}</ul>
          <button className="btn-primary" onClick={use}>Use it</button>
        </div>
      )}
      {message && <p className={message.ok ? 'text-hub-green' : 'text-hub-red'}>{message.text}</p>}
    </div>
  )
}
