// The router part of a Server tab's "Getting through" card (core/main/net/routerPorts.ts): offer
// to open the game's server ports on the router while its servers run, then say whether the
// router did it, and what else works when it can't (forward by hand, a playit.gg tunnel).
import { useEffect, useState } from 'react'
import { CheckCircle2, Router, AlertTriangle, ExternalLink } from 'lucide-react'
import { Button } from '../ds'

interface RouterState { state: 'off' | 'idle' | 'opening' | 'open' | 'failed'; ports: Array<{ port: number; protocol: string }>; externalIp: string | null; error?: string; reason?: string }

const portList = (ports: Array<{ port: number; protocol: string }>) => ports.map(p => `${p.port}/${p.protocol}`).join(', ')

export function RouterPortsSection({ gameId, gameName, ports }: { gameId: string; gameName: string; ports?: Array<{ port: number; protocol: string }> }) {
  const [st, setSt] = useState<RouterState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    const read = () => window.hub.routerPorts.state(gameId).then((r: any) => { if (alive && r?.success) setSt(r) }).catch(() => undefined)
    void read()
    const t = setInterval(read, 4000)
    return () => { alive = false; clearInterval(t) }
  }, [gameId])
  if (!st) return null
  const turnOn = async () => {
    setBusy(true)
    await window.hub.appSettings.set({ routerPorts: true }).catch(() => undefined)
    setSt(await window.hub.routerPorts.state(gameId).then((r: any) => r?.success ? r : st))
    setBusy(false)
  }
  const shown = st.ports.length ? st.ports : (ports || [])
  return (
    <div className="space-y-2 border-t border-hub-border pt-3 mt-1">
      {st.state === 'off' && (
        <>
          <p className="text-sm text-hub-subtext">Friends outside your home can only join once {gameName}'s ports are open on your router. The app can ask your router to open them while a server runs, and close them when it stops.</p>
          <Button variant="secondary" icon={<Router size={16} />} loading={busy} onClick={turnOn}>Open them on my router automatically</Button>
        </>
      )}
      {st.state === 'idle' && <p className="text-sm text-hub-subtext flex items-start gap-2"><Router size={16} className="mt-0.5 shrink-0" aria-hidden />Your router opens the ports when a server starts (Settings &gt; Network).</p>}
      {st.state === 'opening' && <p className="text-sm text-hub-subtext flex items-start gap-2"><Router size={16} className="mt-0.5 shrink-0" aria-hidden />Asking your router to open {portList(shown)}…</p>}
      {st.state === 'open' && <p className="text-sm text-hub-success flex items-start gap-2"><CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden />Your router forwards {portList(st.ports)} to this computer while the server runs.</p>}
      {st.state === 'failed' && (
        <div className="space-y-2">
          <p className="text-sm text-hub-yellow flex items-start gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />{st.error || "Your router didn't open the ports."}</p>
          <p className="text-sm text-hub-subtext">What works instead:</p>
          <ul className="text-sm text-hub-subtext list-disc pl-5 space-y-1">
            {st.reason !== 'cgnat' && <li>Forward {shown.length ? <span className="font-mono text-hub-text">{portList(shown)}</span> : "the server's ports"} to this computer in your router's settings.</li>}
            <li>A free <button className="text-hub-accent hover:underline underline-offset-2 inline-flex items-center gap-1" onClick={() => window.hub.shell.openExternal('https://playit.gg')}>playit.gg<ExternalLink size={12} aria-hidden /></button> tunnel: install their app, make a tunnel for {shown.length ? <span className="font-mono text-hub-text">{portList(shown)}</span> : "the server's port"}, and paste the address it shows into Share (it goes into your share codes, port and all).</li>
          </ul>
        </div>
      )}
    </div>
  )
}
