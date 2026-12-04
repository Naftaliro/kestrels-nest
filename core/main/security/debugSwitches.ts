// Command-line switches that would let another program on the PC drive the app (Chromium's
// DevTools protocol over a port or pipe, Node's inspector). The packaged app refuses to start
// with any of them; `npm run dev` and other unpackaged runs keep them (app.isPackaged).
// The fuses already turn off Node's --inspect and NODE_OPTIONS; Chromium's own
// --remote-debugging-* switches have no fuse, so this is the check. No Electron in here.

const BLOCKED = /^(remote-debugging-(port|pipe|address|targets)|remote-allow-origins|inspect(-brk|-port|-publish-uid)?|debug(-brk|-port)?|js-flags)$/

// The blocked switches in a command line. Chromium reads "--name", and on Windows also "-name"
// and "/name", case-insensitively there; everything is checked, also after a bare "--"
export function debugSwitchesIn(argv: string[], os: NodeJS.Platform = process.platform): string[] {
  const out: string[] = []
  for (const arg of argv.slice(1)) {
    if (typeof arg !== 'string') continue
    const m = (os === 'win32' ? /^(?:--|-|\/)([^=\s]+)/ : /^--?([^=\s]+)/).exec(arg)
    if (!m) continue
    const name = os === 'win32' ? m[1].toLowerCase() : m[1]
    if (BLOCKED.test(name)) out.push(name)
  }
  return [...new Set(out)]
}
