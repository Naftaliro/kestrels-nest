// The strip along the bottom while a controller is in use: which buttons do something on this
// screen ("A Select  B Back  LB RB Tabs ..."). It shows once a controller is used (from the
// start in Steam's Game Mode) and goes when the mouse or keyboard is used again. Settings >
// Controller turns it off.

import { useEffect, useState } from 'react'
import { usePad } from './padStore'
import { hintsFor, type Hint } from './hints'
import { hintContext } from './dom'
import { Glyph, glyphName } from './Glyph'
import { useShell } from '../store'
import { controllerSupport } from '../gamepad'

const same = (a: Hint[], b: Hint[]) => a.length === b.length && a.every((h, i) => h.label === b[i].label && h.glyphs.join() === b[i].glyphs.join())

export function PadHints() {
  const mode = usePad(s => s.input.mode)
  const on = usePad(s => s.hintsOn)
  const game = usePad(s => s.gameMode)
  const view = useShell(s => s.view)
  const visible = on && mode === 'pad' && controllerSupport()
  const [hints, setHints] = useState<Hint[]>([])

  useEffect(() => {
    if (!visible) return
    const steamKeyboard = game.gameMode || game.deck
    const update = () => {
      const next = hintsFor(hintContext(view, steamKeyboard))
      setHints(was => (same(was, next) ? was : next))
    }
    update()
    // what's on screen changes with focus, and with things that open by themselves (a dialog, a
    // page that finished loading): a light look twice a second while it shows
    const timer = setInterval(update, 500)
    const soon = () => requestAnimationFrame(update)
    document.addEventListener('focusin', soon)
    document.addEventListener('focusout', soon)
    return () => { clearInterval(timer); document.removeEventListener('focusin', soon); document.removeEventListener('focusout', soon) }
  }, [visible, view, game])

  if (!visible) return null
  return (
    <div role="region" aria-label="Controller buttons" data-pad-skip
      className="fixed inset-x-0 bottom-0 z-[70] h-10 px-4 flex items-center gap-5 bg-hub-mantle border-t border-hub-border overflow-hidden fade-in">
      {hints.map(h => (
        <span key={`${h.glyphs.join('-')}:${h.label}`} className="flex items-center gap-1.5 whitespace-nowrap text-sm text-hub-text flex-shrink-0">
          {h.glyphs.map((g, i) => (
            <span key={g + i} className="flex items-center gap-1">
              {i > 0 && h.joiner && <span aria-hidden className="text-xs text-hub-muted">{h.joiner}</span>}
              <Glyph g={g} />
            </span>
          ))}
          <span className="sr-only">{h.glyphs.map(glyphName).join(h.joiner ? ' + ' : ' or ')}:</span>
          <span>{h.label}</span>
        </span>
      ))}
    </div>
  )
}
