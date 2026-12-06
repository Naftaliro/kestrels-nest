// The window's side of the startup timing line (shared/startupTiming.ts): when the first
// content was painted, when the shell's first render reached the screen, and when the library
// showed what detection found. Sent once; the main process logs it.

let shell: number | undefined
let sent = false

// after the next frame is on screen (a frame, then a task after it)
const afterPaint = (fn: () => void) => requestAnimationFrame(() => setTimeout(fn, 0))

function firstPaint(): Promise<number | undefined> {
  const now = () => performance.getEntriesByName('first-contentful-paint')[0]
  const at = (e: PerformanceEntry | undefined) => (e ? performance.timeOrigin + e.startTime : undefined)
  if (now()) return Promise.resolve(at(now()))
  return new Promise(resolve => {
    try {
      const obs = new PerformanceObserver(list => {
        const e = list.getEntriesByName('first-contentful-paint')[0]
        if (e) { obs.disconnect(); resolve(at(e)) }
      })
      obs.observe({ type: 'paint', buffered: true })
      // never painted with content (hidden window): send without it
      setTimeout(() => { obs.disconnect(); resolve(at(now())) }, 10_000)
    } catch { resolve(undefined) }
  })
}

// the shell rendered for the first time
export function markShellRendered(): void {
  if (shell === undefined) afterPaint(() => { shell ??= Date.now() })
}

// the first detection answered and is in the store: once it's painted, send everything
export function markLibraryReady(): void {
  if (sent) return
  sent = true
  afterPaint(() => {
    const library = Date.now()
    void firstPaint().then(fp => {
      try { window.hub?.diagnostics?.startup?.({ firstPaint: fp, shell, library }) } catch { /* a browser on a headless host: nothing to log */ }
    })
  })
}
