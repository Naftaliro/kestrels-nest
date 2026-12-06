// A server's log: the newest lines in view (it follows new lines while it's at the bottom, and
// stays put once someone scrolls up to read), long lines wrapped instead of a sideways
// scrollbar. Each game loads the lines; this only shows them.

import { useLayoutEffect, useRef } from 'react'
import { nearBottom } from './logic'

export function LogBox({ lines, empty = 'No log yet: start the server.', label = 'Server log' }: { lines: string[]; empty?: string; label?: string }) {
  const ref = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [lines])
  return (
    // a named region people can scroll with the keyboard; not role="log", which would read every
    // new line of a busy server out loud (start, stop and problems come as toasts)
    <pre ref={ref} tabIndex={0} role="region" aria-label={label}
      onScroll={e => { const el = e.currentTarget; follow.current = nearBottom(el.scrollTop, el.clientHeight, el.scrollHeight) }}
      className="console-output max-h-80 overflow-y-auto overflow-x-hidden text-xs bg-hub-base rounded-lg p-3 text-hub-subtext whitespace-pre-wrap break-words">
      {lines.length ? lines.join('\n') : empty}
    </pre>
  )
}
