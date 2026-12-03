// Discord channels for server alerts: the list (masked links only, on/off, which messages,
// test, replace, remove) and the form to add one. Used on the Settings page (every game) and
// inside a game's server settings (that server only, PZ).

import { useEffect, useState } from 'react'
import { Send, Plus, Trash2, Link2, ChevronDown, ChevronRight, CheckCircle2, AlertCircle, MessageSquare } from 'lucide-react'
import { Button, Badge } from '../ds'
import { Details } from '../ds/Details'
import { useNotify } from './notifyStore'
import { Switch } from './Switch'
import { ALERT_KINDS } from '../../../shared/notify/events'
import { webhookProblem } from '../../../shared/notify/webhook'
import type { WebhookTarget } from '../../../shared/notify/settings'
import { GAMES, gameById } from '../../../games/index'

type Msg = { ok: boolean; text: string } | null

function Result({ msg }: { msg: Msg }) {
  if (!msg) return null
  return (
    <p role="status" className={`text-sm flex items-center gap-1.5 ${msg.ok ? 'text-hub-success' : 'text-hub-warn'}`}>
      {msg.ok ? <CheckCircle2 size={14} aria-hidden /> : <AlertCircle size={14} aria-hidden />} {msg.text}
    </p>
  )
}

export function HowToGetALink() {
  return (
    <Details label="How do I get a webhook link?">
      <ol className="list-decimal pl-5 space-y-1">
        <li>In Discord, hover over the channel for the updates and click the gear (<b>Edit Channel</b>).</li>
        <li>Go to <b>Integrations</b>, then <b>Webhooks</b>, then <b>New Webhook</b>.</li>
        <li>Click the new webhook, then <b>Copy Webhook URL</b>, and paste it here.</li>
      </ol>
      <p className="mt-2">You need to be an admin of that Discord server (or have "Manage Webhooks"). Anyone with the link can post in the channel, so the app keeps it to itself: it never goes into share codes or diagnostics, and it only shows the end of it.</p>
    </Details>
  )
}

function scopeText(t: WebhookTarget, serverName?: (gameId: string, profileId: string) => string | undefined): string {
  const game = gameById(t.gameId)?.name || t.gameId
  if (!t.profileId) return `All ${game} servers`
  return `${game} · ${serverName?.(t.gameId, t.profileId) || t.label}`
}

function WebhookRow({ t, serverName }: { t: WebhookTarget; serverName?: (gameId: string, profileId: string) => string | undefined }) {
  const setView = useNotify(s => s.setView)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Msg>(null)
  const [replacing, setReplacing] = useState(false)
  const [newUrl, setNewUrl] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)

  const update = async (patch: Record<string, unknown>) => { const r = await window.hub.notify.updateWebhook(t.id, patch); if (r.success) setView(r) }
  const test = async () => {
    setBusy(true); setMsg(null)
    const r = await window.hub.notify.testWebhook({ id: t.id }) as { success: boolean; message: string }
    setBusy(false); setMsg({ ok: r.success, text: r.message })
    void useNotify.getState().loadView()
  }
  const replace = async () => {
    const r = await window.hub.notify.replaceWebhook(t.id, newUrl)
    if (r.success) { setView(r); setReplacing(false); setNewUrl(''); setMsg({ ok: true, text: 'Link replaced.' }) } else setMsg({ ok: false, text: r.message })
  }
  const remove = async () => { const r = await window.hub.notify.removeWebhook(t.id); if (r.success) setView(r) }
  const chosen = ALERT_KINDS.filter(k => t.events[k.kind]).length

  return (
    <li className="rounded-lg border border-hub-border bg-hub-mantle/40 p-4 space-y-3">
      <div className="flex items-start gap-3">
        <MessageSquare size={18} className="mt-0.5 text-hub-accent flex-shrink-0" aria-hidden />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-hub-text truncate">{scopeText(t, serverName)}</p>
          <p className="text-xs text-hub-muted font-mono truncate" title="The link is hidden; only its end is shown">{t.masked}</p>
        </div>
        <Switch label={`Post to this channel (${scopeText(t, serverName)})`} checked={t.enabled} onChange={on => void update({ enabled: on })} />
      </div>
      {t.lastError && <p className="text-sm text-hub-warn flex items-start gap-1.5"><AlertCircle size={14} className="mt-0.5 flex-shrink-0" aria-hidden />{t.lastError}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<Send size={14} />} loading={busy} onClick={test}>Send test message</Button>
        <Button size="sm" variant="ghost" icon={open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} aria-expanded={open} onClick={() => setOpen(!open)}>
          Messages ({chosen})
        </Button>
        <Button size="sm" variant="ghost" icon={<Link2 size={14} />} onClick={() => { setReplacing(!replacing); setMsg(null) }}>Replace link</Button>
        {confirmRemove
          ? <><Button size="sm" variant="danger" onClick={remove}>Remove it</Button><Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>Keep</Button></>
          : <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setConfirmRemove(true)}>Remove</Button>}
      </div>
      <Result msg={msg} />
      {replacing && (
        <div className="flex gap-2">
          <input type="password" autoComplete="off" spellCheck={false} aria-label="New webhook link" className="input" placeholder="https://discord.com/api/webhooks/..." value={newUrl} onChange={e => setNewUrl(e.target.value)} />
          <Button size="md" disabled={!!webhookProblem(newUrl)} onClick={replace}>Save</Button>
        </div>
      )}
      {open && (
        <fieldset className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
          <legend className="text-xs text-hub-muted mb-1">What this channel hears about. Your friends usually want less than you do.</legend>
          {ALERT_KINDS.map(k => (
            <label key={k.kind} className="flex items-center gap-2 min-h-[32px] text-sm text-hub-text cursor-pointer">
              <input type="checkbox" className="w-4 h-4 accent-[#cba6f7]" checked={t.events[k.kind]} onChange={e => void update({ events: { [k.kind]: e.target.checked } })} />
              {k.label}
            </label>
          ))}
        </fieldset>
      )}
    </li>
  )
}

// The servers a game has, for "which server posts here"
function useServers(gameId: string) {
  const [servers, setServers] = useState<Array<{ id: string; name: string }>>([])
  useEffect(() => {
    let live = true
    setServers([])
    window.hub.servers.list(gameId).then((r: { success: boolean; servers?: Array<{ id: string; name: string }> }) => { if (live && r.success) setServers(r.servers || []) }).catch(() => undefined)
    return () => { live = false }
  }, [gameId])
  return servers
}

const HOST_GAMES = GAMES.filter(g => g.capabilities.includes('server') && g.status === 'ready')

export function AddWebhook({ gameId: fixedGame, profileId: fixedProfile, serverName, onDone }: { gameId?: string; profileId?: string; serverName?: string; onDone?: () => void }) {
  const setView = useNotify(s => s.setView)
  const [gameId, setGameId] = useState(fixedGame || HOST_GAMES[0]?.id || '')
  const [profileId, setProfileId] = useState(fixedProfile || '')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<'test' | 'add' | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const servers = useServers(gameId)
  const problem = url.trim() ? webhookProblem(url) : null
  const label = fixedProfile ? (serverName || 'Server') : profileId ? servers.find(s => s.id === profileId)?.name : undefined

  const test = async () => {
    setBusy('test'); setMsg(null)
    const r = await window.hub.notify.testWebhook({ url, ...(label ? { label } : {}) }) as { success: boolean; message: string }
    setBusy(null); setMsg({ ok: r.success, text: r.message })
  }
  const add = async () => {
    setBusy('add'); setMsg(null)
    const r = await window.hub.notify.addWebhook({ url, gameId, ...(profileId ? { profileId } : {}), ...(label ? { label } : {}) })
    setBusy(null)
    if (!r.success) { setMsg({ ok: false, text: r.message }); return }
    setView(r)
    setUrl('')
    setMsg({ ok: true, text: 'Added. Server updates will go to that channel.' })
    onDone?.()
  }

  return (
    <div className="space-y-3">
      {!fixedGame && (
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block text-sm text-hub-subtext">Game
            <select className="select mt-1" value={gameId} onChange={e => { setGameId(e.target.value); setProfileId('') }}>
              {HOST_GAMES.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
          <label className="block text-sm text-hub-subtext">Server
            <select className="select mt-1" value={profileId} onChange={e => setProfileId(e.target.value)}>
              <option value="">All its servers</option>
              {servers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      )}
      <label className="block text-sm text-hub-subtext">Discord webhook link
        <input type="password" autoComplete="off" spellCheck={false} className="input mt-1" placeholder="https://discord.com/api/webhooks/..." value={url} onChange={e => { setUrl(e.target.value); setMsg(null) }} />
      </label>
      {problem && <p className="text-sm text-hub-warn flex items-center gap-1.5"><AlertCircle size={14} aria-hidden /> {problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button icon={<Send size={16} />} disabled={!url.trim() || !!problem} loading={busy === 'test'} onClick={test}>Send test message</Button>
        <Button variant="primary" icon={<Plus size={16} />} disabled={!url.trim() || !!problem || !gameId} loading={busy === 'add'} onClick={add}>Add channel</Button>
      </div>
      <Result msg={msg} />
      <HowToGetALink />
    </div>
  )
}

export function WebhookList({ filter, serverName, empty }: { filter?: (t: WebhookTarget) => boolean; serverName?: (gameId: string, profileId: string) => string | undefined; empty?: string }) {
  const view = useNotify(s => s.view)
  const list = (view?.settings.webhooks || []).filter(t => !filter || filter(t))
  if (!list.length) return empty ? <p className="text-sm text-hub-muted">{empty}</p> : null
  return <ul className="space-y-3">{list.map(t => <WebhookRow key={t.id} t={t} serverName={serverName} />)}</ul>
}

// One server's Discord channel, for a game's own server settings (PZ). The whole game's
// channels are mentioned, since they post this server's news too
export function ServerDiscordCard({ gameId, profileId, serverName }: { gameId: string; profileId: string; serverName: string }) {
  const view = useNotify(s => s.view)
  const [adding, setAdding] = useState(false)
  useEffect(() => { if (!view) void useNotify.getState().loadView().catch(() => undefined) }, [])
  const mine = (view?.settings.webhooks || []).filter(t => t.gameId === gameId && t.profileId === profileId)
  const wholeGame = (view?.settings.webhooks || []).filter(t => t.gameId === gameId && !t.profileId)
  return (
    <div className="space-y-3">
      <p className="text-sm text-hub-subtext">Post to a Discord channel when the server comes online (with the address to join), crashes, restarts or gets stopped. You choose which messages.</p>
      <WebhookList filter={t => t.gameId === gameId && t.profileId === profileId} serverName={() => serverName} />
      {wholeGame.length > 0 && <p className="text-xs text-hub-muted"><Badge tone="info">{wholeGame.length === 1 ? '1 channel' : `${wholeGame.length} channels`}</Badge> for all {gameById(gameId)?.name} servers also get this server's news (Settings, Alerts).</p>}
      {mine.length === 0 || adding
        ? <AddWebhook gameId={gameId} profileId={profileId} serverName={serverName} onDone={() => setAdding(false)} />
        : <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding(true)}>Add another channel</Button>}
    </div>
  )
}
