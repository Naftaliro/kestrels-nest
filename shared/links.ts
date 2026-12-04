// Join links: `<protocol>://join/<share code>` (protocol from shared/brand.ts) opens the app on
// "Join a friend" with the code filled in. The app never installs anything from a link by itself:
// it shows what the code would add and waits for a click.
//
// A link comes from outside (a browser, a chat app, the command line), so it's checked strictly
// here before anything else looks at it: the exact scheme and host, a code made only of the
// characters a share code has, a length limit, nothing else (no query, no fragment, no
// percent-escapes, no extra path). The code itself is then checked again by decodeShareCode.

import { BRAND } from './brand'

// Windows passes a link on the command line, which is capped at 32767 characters; a real code is
// far shorter, and anything near the cap is a mistake or an attack
export const JOIN_LINK_MAX = 16 * 1024

const CODE = new RegExp(`^${BRAND.shareCodePrefix}\\.[A-Za-z0-9_-]{8,}\\.[0-9a-fA-F]{12}$`)

export type JoinLinkResult = { ok: true; code: string } | { ok: false; error: string }

export function joinLink(code: string): string {
  return `${BRAND.protocol}://join/${code}`
}

// The website's join page with the code in the fragment, or null while there's no site
export function webJoinLink(code: string, page: string | null = BRAND.joinPageUrl): string | null {
  return page ? `${page}#${code}` : null
}

// A pasted website join link (https://.../join/#<code>): the code, or null if it isn't one.
// Only our own join page counts, compared without the scheme's and host's case
function codeFromWebLink(t: string, page: string | null): string | null {
  if (!page) return null
  const head = t.slice(0, page.length)
  if (head.toLowerCase() !== page.toLowerCase() || t[page.length] !== '#') return null
  const code = t.slice(page.length + 1)
  return isShareCodeShape(code) ? code : null
}

export function isShareCodeShape(code: string): boolean {
  return CODE.test(code)
}

export function parseJoinLink(input: unknown): JoinLinkResult {
  if (typeof input !== 'string') return { ok: false, error: "That isn't a link." }
  if (input.length > JOIN_LINK_MAX) return { ok: false, error: 'That link is too long.' }
  const prefix = `${BRAND.protocol}://join/`
  // the scheme is case-insensitive (Windows may hand it over as typed); the rest isn't touched
  if (input.slice(0, prefix.length).toLowerCase() !== prefix) return { ok: false, error: `Join links start with ${prefix}` }
  let code = input.slice(prefix.length)
  // some launchers add a trailing slash
  if (code.endsWith('/')) code = code.slice(0, -1)
  if (!code) return { ok: false, error: 'The link has no code in it.' }
  if (!isShareCodeShape(code)) return { ok: false, error: "The code in that link isn't a share code. Ask for the link again." }
  return { ok: true, code }
}

// The first join link on a command line (Windows and Linux hand the link over as an argument,
// both on the first start and to the copy that's already open). Anything that only looks like
// a link but doesn't pass is ignored, not half-used
export function findJoinLink(argv: readonly string[]): string | null {
  const prefix = `${BRAND.protocol}:`
  for (const arg of argv) {
    if (typeof arg !== 'string' || arg.slice(0, prefix.length).toLowerCase() !== prefix) continue
    const r = parseJoinLink(arg)
    if (r.ok) return r.code
  }
  return null
}

// What someone pasted into "Join a friend": a bare code, a whole join link (from a chat app
// that didn't make it clickable), or the website's join link. A link that doesn't parse is passed on as typed, so the
// share-code check can say what's wrong with it
export function codeFromPaste(text: string, page: string | null = BRAND.joinPageUrl): string {
  const t = text.trim()
  if (t.length > JOIN_LINK_MAX) return t
  const web = codeFromWebLink(t, page)
  if (web) return web
  if (t.slice(0, BRAND.protocol.length + 1).toLowerCase() === `${BRAND.protocol}:`) {
    const r = parseJoinLink(t)
    return r.ok ? r.code : t
  }
  return t
}
