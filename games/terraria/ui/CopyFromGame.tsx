// "Copy from my game": the player's own tModLoader keeps each mod's settings in its ModConfigs
// folder once they change them in the game, so the easy way to set up a server-side config is
// to set it in the game and copy it here. Replaced files go to the config history (Undo works).

import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { Badge, Button, Dialog, toast } from '../../../core/ui/ds'
import { call } from './api'
import { errorText } from '../../../shared/errorText'

interface Offer {
  fileName: string
  label: string
  status: 'new' | 'different' | 'same'
  clientSide: boolean
  onServer: boolean
  suggested: boolean
}

const STATUS: Record<Offer['status'], string> = { new: 'Not on the server yet', different: 'Different on the server', same: 'Already the same' }

export function CopyFromGameButton({ serverId, onCopied, size = 'sm', variant = 'ghost' }: {
  serverId: string; onCopied: () => void; size?: 'sm' | 'md'; variant?: 'ghost' | 'secondary' | 'primary'
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size={size} variant={variant} icon={<Copy size={size === 'sm' ? 14 : 16} />} onClick={() => setOpen(true)}>Copy from my game</Button>
      {open && <CopyFromGameDialog serverId={serverId} onClose={() => setOpen(false)} onCopied={onCopied} />}
    </>
  )
}

function CopyFromGameDialog({ serverId, onClose, onCopied }: { serverId: string; onClose: () => void; onCopied: () => void }) {
  const [data, setData] = useState<{ found: boolean; offers: Offer[] } | null>(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    call<{ found: boolean; offers: Offer[] }>('modconfigs:fromClient', serverId).then(r => {
      if (!live) return
      if (r.success === false) { setError(r.message || "Couldn't look in your game's folder."); return }
      setData({ found: r.found, offers: r.offers || [] })
      setPicked(new Set((r.offers || []).filter(o => o.suggested).map(o => o.fileName)))
    }).catch(e => live && setError(String(e?.message || e)))
    return () => { live = false }
  }, [serverId])

  const toggle = (name: string) => setPicked(p => { const n = new Set(p); if (n.has(name)) n.delete(name); else n.add(name); return n })
  const copy = async () => {
    setBusy(true)
    const r = await call<{ copied: number; failed?: string[] }>('modconfigs:copyFromClient', serverId, [...picked]).catch(e => ({ success: false, message: errorText(e), copied: 0, failed: undefined }))
    setBusy(false)
    if (r.success === false) { toast({ tone: 'danger', title: "Couldn't copy the settings", body: r.message }); return }
    const title = r.copied === 1 ? 'Copied 1 settings file' : `Copied ${r.copied} settings files`
    if (r.failed?.length) toast({ tone: 'warn', title, body: `Not copied: ${r.failed.join(', ')}. ${r.message || ''}`.trim() })
    else toast({ tone: 'success', title, body: 'They count from the next start. Undo last save puts a replaced file back.' })
    onCopied()
    onClose()
  }

  const offers = data?.offers || []
  const usable = offers.filter(o => o.status !== 'same')
  return (
    <Dialog open onClose={onClose} title="Copy mod settings from my game" icon={<Copy size={18} />} size="lg"
      description="Set a mod up in your own game (Mod Configuration), then copy its settings file to this server."
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!picked.size || busy} onClick={() => void copy()}>
          {!picked.size ? 'Copy' : picked.size === 1 ? 'Copy 1 file' : `Copy ${picked.size} files`}
        </Button>
      </>}>
      {error && <p className="text-sm text-hub-red">{error}</p>}
      {!error && !data && <p className="text-sm text-hub-subtext">Looking in your game's folder...</p>}
      {data && !data.found && <p className="text-sm text-hub-subtext">tModLoader on this PC has no mod settings folder yet. Start tModLoader, change a mod's settings in Mod Configuration, then come back.</p>}
      {data && data.found && !offers.length && <p className="text-sm text-hub-subtext">Your game has no mod settings files yet. They appear once you change a mod's settings in the game's Mod Configuration menu.</p>}
      {data && data.found && offers.length > 0 && (
        <div className="space-y-1 max-h-[50vh] overflow-y-auto" role="group" aria-label="Settings files in your game">
          {offers.map(o => {
            const off = o.status === 'same'
            return (
              <label key={o.fileName} className={`flex items-start gap-3 px-3 py-2 rounded-lg ${off ? 'opacity-50' : 'hover:bg-hub-card cursor-pointer'}`}>
                <input type="checkbox" className="w-4 h-4 mt-0.5 accent-[#cba6f7]" disabled={off} checked={picked.has(o.fileName)} onChange={() => toggle(o.fileName)} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-hub-text truncate">{o.label}</span>
                  <span className="block text-xs text-hub-subtext">
                    {STATUS[o.status]}
                    {o.clientSide ? ' · its name says client-side, so it does nothing on a server' : ''}
                    {!o.onServer ? " · this mod isn't on the server" : ''}
                  </span>
                </span>
                {o.status === 'different' && <Badge tone="warn" className="flex-shrink-0">Replaces</Badge>}
              </label>
            )
          })}
          {!usable.length && <p className="text-xs text-hub-subtext pt-2">The server already has every one of these.</p>}
        </div>
      )}
    </Dialog>
  )
}
