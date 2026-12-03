// Settings > Alerts: what the app tells you about, how (pop-ups, desktop notifications), quiet
// hours, the tray, and Discord channels. Every change saves right away.

import { useEffect, useState } from 'react'
import { Bell, Moon, PanelBottom, MessageSquare, Plus, Sparkles } from 'lucide-react'
import { Button, Card, CardHeader } from '../ds'
import { useNotify } from './notifyStore'
import { SwitchRow } from './Switch'
import { AddWebhook, WebhookList } from './Webhooks'
import { ALERT_KINDS } from '../../../shared/notify/events'
import { BRAND } from '../../../shared/brand'

export default function AlertsSettings() {
  const { view, patch, loadView } = useNotify()
  const [adding, setAdding] = useState(false)
  const [names, setNames] = useState<Record<string, string>>({})
  const isLinux = window.hub.platform.os === 'linux'

  useEffect(() => { void loadView().catch(() => undefined) }, [])
  // server names for the Discord list (the names change, the ids don't)
  const gameIds = [...new Set((view?.settings.webhooks || []).filter(t => t.profileId).map(t => t.gameId))].join(',')
  useEffect(() => {
    if (!gameIds) return
    void Promise.all(gameIds.split(',').map(async g => {
      const r = await window.hub.servers.list(g).catch(() => null) as { success: boolean; servers?: Array<{ id: string; name: string }> } | null
      return (r?.servers || []).map(s => [`${g}/${s.id}`, s.name] as const)
    })).then(all => setNames(Object.fromEntries(all.flat())))
  }, [gameIds])

  if (!view) return null
  const s = view.settings
  const trayWord = isLinux ? 'the system tray' : 'the notification area (by the clock)'

  return (
    <div id="alerts" className="space-y-4 scroll-mt-4">
      <Card>
        <CardHeader icon={<Bell size={18} />} title="Alerts" subtitle="What the app tells you about your servers. They show up under the bell at the top." />
        <fieldset>
          <legend className="text-sm font-medium text-hub-text mb-1">Tell me when</legend>
          <div className="divide-y divide-hub-border/60">
            {ALERT_KINDS.map(k => (
              <SwitchRow key={k.kind} label={k.label} {...(k.hint ? { hint: k.hint } : {})} checked={s.events[k.kind]} onChange={on => void patch({ events: { [k.kind]: on } })} />
            ))}
          </div>
        </fieldset>
        <div className="mt-4 pt-3 border-t border-hub-border space-y-1">
          <SwitchRow label="Pop-ups inside the app" hint="A short note in the corner. Everything is under the bell either way." checked={s.toasts} onChange={on => void patch({ toasts: on })} />
          <SwitchRow label={`Desktop notifications`} hint={view.desktopSupported ? `When ${BRAND.shortName} isn't the window in front. Click one to go to that server.` : "This computer doesn't offer desktop notifications."} checked={s.desktop && view.desktopSupported} disabled={!view.desktopSupported} onChange={on => void patch({ desktop: on })} />
          <div className="pt-2">
            <Button size="sm" icon={<Sparkles size={14} />} onClick={() => void window.hub.notify.example()}>Show me an example</Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader icon={<Moon size={18} />} title="Quiet hours" subtitle="No pop-ups or desktop notifications at night. The bell still lists everything, and Discord isn't affected." />
        <SwitchRow label="Use quiet hours" checked={s.quietHours.enabled} onChange={on => void patch({ quietHours: { enabled: on } })} />
        <div className={`flex flex-wrap items-center gap-3 mt-2 text-sm text-hub-subtext ${s.quietHours.enabled ? '' : 'opacity-60'}`}>
          <label className="flex items-center gap-2">From
            <input type="time" className="input !w-32" value={s.quietHours.from} disabled={!s.quietHours.enabled} onChange={e => void patch({ quietHours: { from: e.target.value } })} />
          </label>
          <label className="flex items-center gap-2">to
            <input type="time" className="input !w-32" value={s.quietHours.to} disabled={!s.quietHours.enabled} onChange={e => void patch({ quietHours: { to: e.target.value } })} />
          </label>
        </div>
        <SwitchRow label="Still tell me when a server crashes" checked={s.quietHours.crashesStillShow} disabled={!s.quietHours.enabled} onChange={on => void patch({ quietHours: { crashesStillShow: on } })} />
      </Card>

      <Card>
        <CardHeader icon={<PanelBottom size={18} />} title="Tray icon" subtitle={`An icon in ${trayWord} with your running servers: open or stop them from there.`} />
        <SwitchRow label="Show the tray icon" checked={s.tray} onChange={on => void patch({ tray: on, ...(on ? {} : { keepRunningOnClose: false }) })} />
        <SwitchRow label="Keep servers running when I close the window"
          hint={s.tray ? `Closing the window while servers run hides ${BRAND.shortName} to the tray instead of asking. Quit from the tray icon.` : 'Needs the tray icon, so you can get back to the app.'}
          checked={s.keepRunningOnClose && s.tray} disabled={!s.tray} onChange={on => void patch({ keepRunningOnClose: on })} />
        {isLinux && <p className="text-xs text-hub-muted mt-2">Some Linux desktops (GNOME without the AppIndicator extension) don't show tray icons.</p>}
      </Card>

      <Card>
        <CardHeader icon={<MessageSquare size={18} />} title="Discord" subtitle="Post server news to a Discord channel, for one server or all of a game's servers. Joins and leaves that come together are sent as one message." />
        <div className="space-y-4">
          <WebhookList serverName={(g, p) => names[`${g}/${p}`]} empty="No Discord channels yet." />
          {adding || !s.webhooks.length
            ? <AddWebhook onDone={() => setAdding(false)} />
            : <Button icon={<Plus size={16} />} onClick={() => setAdding(true)}>Add a Discord channel</Button>}
          {!view.encrypted && s.webhooks.length > 0 && (
            <p className="text-xs text-hub-muted">This computer has no keyring, so the links are kept in a file only your account can read.</p>
          )}
        </div>
      </Card>
    </div>
  )
}
