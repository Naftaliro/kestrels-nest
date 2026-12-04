// "Join a friend": paste a share code (or a join link), see exactly what it would add, then add
// it with one click. Nothing changes before that click, also for a code that came from a link.
// Used by the Join dialog (sidebar, Overview, join links) and the setup guide.

import { useEffect, useRef, useState } from 'react'
import { ClipboardPaste, ShieldCheck, Loader2 } from 'lucide-react'
import { gameById } from '../../../games/index'
import { BRAND } from '../../../shared/brand'
import { codeFromPaste as codeFromInput } from '../../../shared/links'
import { GameIcon } from '../library/GameArt'
import { useShell } from '../store'
import { Button, ErrorPanel, toast } from '../ds'
import { SharePreviewList } from '../share/SharePreviewList'
import type { SharePreview } from '../../../shared/share/preview'

interface Preview { gameId: string; gameName: string; lines: string[]; items?: SharePreview; action?: string; description?: string }

export function JoinFlow({ initialCode = '', onDone, onCancel, fromLink = false, onDescription }: {
  initialCode?: string
  onDone: (gameId: string) => void
  onCancel?: () => void
  // what the code in the box gives the person, when its game says (for the dialog's own line)
  onDescription?: (text: string | undefined) => void
  // came from a clicked link: say so, so nobody wonders why the app popped up
  fromLink?: boolean
}) {
  const { summaries } = useShell()
  const [code, setCode] = useState(initialCode)
  const [checking, setChecking] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const seq = useRef(0)

  // check the code shortly after typing stops (and right away for one from a link)
  useEffect(() => {
    const text = codeFromInput(code)
    setPreview(null); setProblem(null)
    onDescription?.(undefined)
    if (!text) return
    const mine = ++seq.current
    const t = setTimeout(async () => {
      setChecking(true)
      const r = await window.hub.share.preview(text).catch((e: unknown) => ({ success: false, message: String(e) }))
      if (mine !== seq.current) return
      setChecking(false)
      if (r.success) {
        const description = typeof r.description === 'string' ? r.description : undefined
        setPreview({ gameId: r.gameId, gameName: r.gameName, lines: r.lines, ...(r.preview ? { items: r.preview } : {}), ...(typeof r.action === 'string' ? { action: r.action } : {}), ...(description ? { description } : {}) })
        onDescription?.(description)
      } else setProblem(r.message || "That code didn't work.")
    }, code === initialCode ? 0 : 350)
    return () => clearTimeout(t)
  }, [code])

  const paste = async () => {
    const text = await navigator.clipboard.readText().catch(() => '')
    if (text) setCode(text)
  }

  const add = async () => {
    setAdding(true)
    const r = await window.hub.share.import(codeFromInput(code)).catch((e: unknown) => ({ success: false, message: String(e) }))
    setAdding(false)
    if (!r.success) { setProblem(r.message || "Couldn't add it."); setPreview(null); return }
    toast({ tone: 'success', title: r.title || 'Added', body: r.message || `${preview?.gameName || 'The game'} is set up.` })
    onDone(r.gameId || preview?.gameId)
  }

  const game = preview ? gameById(preview.gameId) : undefined

  return (
    <div className="space-y-4">
      {fromLink && <p className="text-sm text-hub-subtext">You opened a join link. Here's what it would add. Nothing changes until you say so.</p>}
      <div className="space-y-2">
        <label htmlFor="join-code" className="block text-sm font-medium text-hub-text">Your friend's code</label>
        <textarea id="join-code" data-spotlight="join-code-input" spellCheck={false}
          className="w-full h-24 p-3 font-mono text-xs bg-hub-crust border border-hub-border rounded-lg text-hub-text select-text resize-none outline-none focus:border-hub-accent focus:ring-1 focus:ring-hub-accent"
          placeholder={`Paste it here. It starts with ${BRAND.shareCodePrefix}.`} value={code} onChange={e => setCode(e.target.value)} />
        <div className="flex items-center gap-3">
          <Button size="sm" icon={<ClipboardPaste size={14} />} onClick={paste}>Paste</Button>
          {checking && <span className="text-xs text-hub-muted flex items-center gap-1.5"><Loader2 size={12} className="animate-spin motion-reduce:animate-none" /> Checking the code...</span>}
        </div>
      </div>

      {problem && (
        <ErrorPanel compact title="That code didn't work" body={<>{problem} <span className="text-hub-muted">Ask your friend to send it again and copy all of it.</span></>} />
      )}

      {preview && (
        <div className="rounded-xl border border-hub-border bg-hub-card p-4 space-y-3 fade-in">
          <div className="flex items-center gap-3">
            {game && <GameIcon game={game} size={40} installed={summaries[game.id]?.installed} />}
            <div className="min-w-0">
              <p className="text-base font-semibold text-hub-text">{preview.gameName}</p>
              {game && !summaries[game.id]?.installed && <p className="text-xs text-hub-warn">You'll need {preview.gameName} installed to play.</p>}
            </div>
          </div>
          <div>
            <p className="text-sm text-hub-subtext mb-1">This will:</p>
            <ul className="text-sm text-hub-text list-disc pl-5 space-y-0.5">{preview.lines.map(l => <li key={l}>{l}</li>)}</ul>
          </div>
          {preview.items && (preview.items.mods.length > 0 || preview.items.configs.length > 0) && <SharePreviewList preview={preview.items} />}
          <p className="text-xs text-hub-muted flex items-start gap-1.5"><ShieldCheck size={14} className="flex-shrink-0 mt-px" aria-hidden /> Only use codes from people you know. Mods come from their official pages, never from the code itself.</p>
        </div>
      )}

      <div className="flex items-center justify-end gap-3 pt-1">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button variant="primary" disabled={!preview} loading={adding} onClick={add}>{preview?.action || 'Add it'}</Button>
      </div>
    </div>
  )
}
