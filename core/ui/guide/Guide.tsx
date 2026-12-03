// "Next step": a banner above a tab saying what to do, and a ring around the thing to click
// (any element with data-spotlight="<target>", see shared/games/ui.ts SPOTLIGHT). The ring
// goes once it's clicked or the banner is closed; with reduced motion it doesn't pulse.

import { useEffect } from 'react'
import { Sparkles, X } from 'lucide-react'
import type { ActiveGuide } from '../store'
import { IconButton } from '../ds'

// Finds the target (it may appear a moment later, after the tab loads), rings it, scrolls it
// into view and focuses it. Clicking it counts as done
export function useSpotlight(target: string | undefined, onDone: () => void) {
  useEffect(() => {
    if (!target) return
    let el: HTMLElement | null = null
    const sel = `[data-spotlight="${CSS.escape(target)}"]`
    const done = () => onDone()
    const find = () => {
      if (el) return true
      const hit = [...document.querySelectorAll<HTMLElement>(sel)].find(x => x.offsetParent !== null)
      if (!hit) return false
      el = hit
      el.classList.add('spotlight-on')
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' })
      el.focus({ preventScroll: true })
      el.addEventListener('click', done, { once: true })
      return true
    }
    let observer: MutationObserver | null = null
    if (!find()) {
      observer = new MutationObserver(() => { if (find()) observer?.disconnect() })
      observer.observe(document.body, { childList: true, subtree: true })
    }
    const giveUp = setTimeout(() => observer?.disconnect(), 15000)
    return () => {
      clearTimeout(giveUp)
      observer?.disconnect()
      if (el) { el.classList.remove('spotlight-on'); el.removeEventListener('click', done) }
    }
  }, [target])
}

export function GuideBanner({ guide, onDismiss }: { guide: ActiveGuide; onDismiss: () => void }) {
  useSpotlight(guide.target, onDismiss)
  return (
    <div role="status" className="mx-6 mt-4 flex items-start gap-3 rounded-xl border border-hub-accent/40 bg-hub-accent/10 px-4 py-3 fade-in">
      <Sparkles size={18} className="text-hub-accent mt-0.5 flex-shrink-0" aria-hidden />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-hub-text">Next step: {guide.title}</p>
        {guide.body && <p className="text-sm text-hub-subtext mt-0.5">{guide.body}</p>}
      </div>
      <IconButton label="Close the tip" size="sm" icon={<X size={16} />} onClick={onDismiss} className="-mr-2 -my-1" />
    </div>
  )
}
