// The one scrubber for anything that leaves the PC as a problem report ("Report a problem",
// "Copy diagnostics"). A report gets pasted into public GitHub issues, so before it is shown,
// copied, saved or put in a link, everything personal comes out:
//   - every secret value the app knows (its secret stores, game passwords, webhook links,
//     tokens, the pairing code, co-op invite secrets): `<secret>`
//   - anything that looks like one even when the app doesn't know the value: Discord webhook
//     links, share codes and join links, `password=...` / `"token": "..."` / `-password x`,
//     `Bearer ...`, a Steam login, a pairing code
//   - the home folder (`~`) and the user name (`<user>`), the computer's name (`<pc>`)
//   - Steam IDs (`<steamid>`) and Steam account / profile names (`<steam name>`)
//   - IP addresses other than loopback (`<ip>`; 127.x, ::1 and the "any address" 0.0.0.0 / ::
//     stay, they say nothing about anyone). Four numbers labelled as a version stay too
//   - e-mail addresses (`<email>`)
// Pure: no Node, Electron or DOM (the window may run it too). Running it twice changes nothing.

import { BRAND } from '../brand'

export interface ScrubContext {
  // secret values the app keeps: cut out wherever they show up (shorter than 4 characters
  // are ignored, they'd cut half of every line)
  secrets?: Iterable<string>
  // the user's home folder(s): C:\Users\me, /home/me
  homes?: string[]
  // the user's login name(s)
  users?: string[]
  // the computer's name
  computerNames?: string[]
  // Steam account and profile names found on this PC
  steamNames?: string[]
}

export const SECRET = '<secret>'
const MIN_SECRET = 4

// names too common to replace as a bare word (the path forms are still replaced): a user
// called "deck" shouldn't turn "Steam Deck" into "Steam <user>"
const COMMON = new Set(['root', 'admin', 'administrator', 'user', 'users', 'steam', 'deck', 'ubuntu', 'guest', 'default', 'public', 'owner', 'home',
  'test', 'pc', 'server', 'game', 'games', 'player', 'host', 'local', 'localhost', 'desktop', 'laptop', 'linux', 'windows', 'steamuser', 'none', 'unknown'])

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// a value as it also shows up in JSON (backslashes and quotes escaped) and in a URL
function forms(v: string): string[] {
  const out = new Set([v])
  const json = JSON.stringify(v).slice(1, -1)
  if (json !== v) out.add(json)
  try { const enc = encodeURIComponent(v); if (enc !== v) out.add(enc) } catch { /* lone surrogate */ }
  return [...out]
}

function cutValues(text: string, values: string[], mark: string): string {
  let out = text
  for (const v of values) if (out.includes(v)) out = out.split(v).join(mark)
  return out
}

// a bare word, case-insensitive, not inside a longer word
function cutWords(text: string, words: string[], mark: string): string {
  let out = text
  for (const w of words) out = out.replace(new RegExp(`(?<![\\w.-])${escapeRe(w)}(?![\\w-])`, 'gi'), mark)
  return out
}

const usable = (w: string | undefined): w is string => !!w && w.trim().length >= 3 && !COMMON.has(w.trim().toLowerCase())

// ── things that look secret whatever their value ────────────────────────────

// values after a password-like label that aren't secrets (states, placeholders)
const NOT_A_VALUE = /^(?:true|false|yes|no|none|null|nil|undefined|on|off|set|unset|not set|empty|missing|ok|hidden|masked|stored|saved|unreadable|required|optional|n\/a|-+|\*+|•+|<[^>]*>)$/i
const KEYWORDS = '(?:password|passwd|passphrase|pwd|token|secret|api[_-]?key|apikey|private[_-]?key|access[_-]?key|cluster[_-]?key|webhook(?:[_-]?url)?)'
const LABEL = `[A-Za-z_.-]*${KEYWORDS}`
// adminPassword=x, "token": "x", ServerPassword = "x y", secret_key: x
// (spaces and tabs only around the = : an empty "Password=" must not take the next line)
const LABELLED = new RegExp(`(\\b${LABEL})(["']?[ \\t]*[:=][ \\t]*)("[^"\\n]*"|'[^'\\n]*'|[^\\s,;&"'}\\])]+)`, 'gi')
// -password x, --token "x", +password x, /pass x (command lines)
const FLAG = /((?:^|[\s"'])(?:-{1,2}|\+|\/)(?:password|passwd|pass|pw|token|secret|apikey|adminpassword|serverpassword|rconpassword))[ \t]+("[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi
// <property name="ServerPassword" value="x"/> (7 Days to Die) and <AdminPassword>x</AdminPassword>
const XML_ATTR = new RegExp(`(name=["'][\\w.-]*${KEYWORDS}["'][ \\t]+value=)(["'])([^"'\\n]*)\\2`, 'gi')
const XML_ELEM = new RegExp(`(<([\\w.-]*${KEYWORDS})>)([^<\\n]+)(</\\2>)`, 'gi')

function labelled(text: string): string {
  return text
    .replace(XML_ATTR, (all, head: string, q: string, value: string) => (!value || NOT_A_VALUE.test(value) ? all : `${head}${q}${SECRET}${q}`))
    .replace(XML_ELEM, (all, open: string, _name: string, value: string, close: string) => (NOT_A_VALUE.test(value.trim()) ? all : `${open}${SECRET}${close}`))
    .replace(LABELLED, (all, label: string, sep: string, value: string) => {
      const bare = value.replace(/^["']|["']$/g, '')
      if (!bare || NOT_A_VALUE.test(bare.trim())) return all
      const q = /^["']/.test(value) ? value[0] : ''
      return `${label}${sep}${q}${SECRET}${q}`
    })
    .replace(FLAG, (all, flag: string, value: string) => {
      const bare = value.replace(/^["']|["']$/g, '')
      if (!bare || NOT_A_VALUE.test(bare) || bare.startsWith('-') || bare.startsWith('+')) return all
      const q = /^["']/.test(value) ? value[0] : ''
      return `${flag} ${q}${SECRET}${q}`
    })
}

const WEBHOOK = /https?:\/\/[\w.-]*discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/[^\s"'<>)\]]+/gi
const SHARE_CODE = new RegExp(`\\b${escapeRe(BRAND.shareCodePrefix)}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{4,}`, 'g')
const JOIN_LINK = new RegExp(`(${escapeRe(BRAND.protocol)}://join/)[^\\s"'<>)\\]]+`, 'gi')
// a join page link carries the code in its #fragment
const JOIN_FRAGMENT = /(\/join\/?#)[A-Za-z0-9._~%-]{8,}/g
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g
const PAIRING = /(pairing code[:\s]+)[A-Z0-9]{4}-?[A-Z0-9]{4}\b/gi
// Valheim's join code (anyone with it finds the server)
const JOIN_CODE = /(join ?code[:\s]+"?)(\d{6})\b/gi
// the device cookie of headless mode
const DEVICE_COOKIE = /((?:__Host-)?kn_device=)[^;\s"']+/g

// ── people and places ───────────────────────────────────────────────────────

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const STEAM_ID = /(?<!\d)7656119\d{10}(?!\d)/g
const STEAM_ID3 = /\[U:1:\d+\]/g
const STEAM_ID2 = /\bSTEAM_[0-5]:[01]:\d+\b/g
const STEAM_LOGIN = /(\+login\s+)(?!anonymous\b)([^\s+]\S*)(\s+(?!\+)\S+)?/gi
const STEAM_LOGGING_IN = /(Logging in user ')([^']+)(')/g

const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d]|\.\d)/g
// a version label right before the dots: "version 1.2.3.4", "v1.2.3.4", "AssemblyVersion=1.0.0.1",
// but not a word that only ends in one ("server 203.0.113.5", "observer", "dev")
const VERSION_BEFORE = /(?<![A-Za-z])(?:version|ver|build|v)[\s:=]*$/i
const CAMEL_VERSION_BEFORE = /[a-z0-9_](?:Version|VERSION|Ver|Build|BUILD)[\s:=]*$/
const IPV6 = /(?<![\w:])[0-9A-Fa-f:]{2,39}(?:%[\w.-]+)?(?![\w:])/g

function ipv4(text: string): string {
  return text.replace(IPV4, (ip, a: string, b: string, c: string, d: string, offset: number, all: string) => {
    const parts = [a, b, c, d].map(Number)
    if (parts.some(n => n > 255)) return ip
    if (parts[0] === 127 || parts.every(n => n === 0)) return ip
    const before = all.slice(Math.max(0, offset - 12), offset)
    if (VERSION_BEFORE.test(before) || CAMEL_VERSION_BEFORE.test(before)) return ip
    return '<ip>'
  })
}

function isIpv6(raw: string): boolean {
  const s = raw.replace(/%.*$/, '')
  const colons = (s.match(/:/g) || []).length
  if (colons < 2 || !/[0-9a-f]/i.test(s)) return false
  const doubles = (s.match(/::/g) || []).length
  if (doubles > 1 || (doubles === 0 && colons !== 7)) return false
  if ((s.startsWith(':') && !s.startsWith('::')) || (s.endsWith(':') && !s.endsWith('::'))) return false
  if (s.split(':').some(g => g.length > 4)) return false
  return true
}

function ipv6(text: string): string {
  return text.replace(IPV6, m => {
    if (!isIpv6(m)) return m
    const s = m.replace(/%.*$/, '').toLowerCase()
    if (s === '::' || s === '::1' || /^0{0,4}(:0{0,4}){6}:0{0,3}1$/.test(s)) return m
    return '<ip>'
  })
}

// C:\Users\me, c:/users/me, C:\\Users\\me (JSON), /home/me -> ~
function cutHome(text: string, home: string): string {
  const h = home.replace(/[\\/]+$/, '')
  const parts = h.split(/[\\/]+/).filter(Boolean)
  // "/" or "C:\" alone isn't a home worth cutting
  if (h.length < 3 || (parts.length < 2 && !h.startsWith('/'))) return text
  const sep = '(?:\\\\\\\\|\\\\|/)'
  // not the tail of a longer path (/srv/root isn't /root)
  const re = new RegExp(`(?<![\\w.~\\\\/-])${h.startsWith('/') ? sep : ''}${parts.map(escapeRe).join(sep)}(?![\\w-])`, 'gi')
  return text.replace(re, '~')
}

function cutUserFolders(text: string, users: string[]): string {
  let out = text
  for (const u of users) {
    if (!u || u.length < 2) continue
    out = out.replace(new RegExp(`((?:\\\\\\\\|\\\\|/)(?:Users|home)(?:\\\\\\\\|\\\\|/))${escapeRe(u)}(?![\\w-])`, 'gi'), '$1<user>')
  }
  return out
}

export function scrubText(text: string, ctx: ScrubContext = {}): string {
  let out = String(text ?? '')

  // 1. the values the app knows, longest first (a password that holds another goes as a whole)
  const secrets = [...new Set([...(ctx.secrets || [])].filter(v => typeof v === 'string' && v.length >= MIN_SECRET))]
    .flatMap(forms).sort((a, b) => b.length - a.length)
  out = cutValues(out, secrets, SECRET)

  // 2. what looks secret whatever the value
  out = out.replace(WEBHOOK, '<webhook link>')
  out = out.replace(JOIN_LINK, '$1<share code>')
  out = out.replace(JOIN_FRAGMENT, '$1<share code>')
  out = out.replace(SHARE_CODE, '<share code>')
  out = out.replace(BEARER, `$1 ${SECRET}`)
  out = out.replace(DEVICE_COOKIE, `$1${SECRET}`)
  out = out.replace(PAIRING, `$1${SECRET}`)
  out = out.replace(JOIN_CODE, '$1<code>')
  out = out.replace(STEAM_LOGIN, (_all, cmd: string, _name: string, pw?: string) => `${cmd}<steam name>${pw ? ` ${SECRET}` : ''}`)
  out = out.replace(STEAM_LOGGING_IN, '$1<steam name>$3')
  out = labelled(out)

  // 3. e-mail addresses (before names: me@example.com shouldn't become <user>@example.com)
  out = out.replace(EMAIL, '<email>')

  // 4. home folder, user name, computer name
  const homes = [...new Set((ctx.homes || []).filter(Boolean))].sort((a, b) => b.length - a.length)
  for (const h of homes) out = cutHome(out, h)
  const users = [...new Set((ctx.users || []).filter(u => !!u && u.trim().length >= 2).map(u => u.trim()))]
  out = cutUserFolders(out, users)
  out = cutWords(out, users.filter(usable), '<user>')
  out = cutWords(out, [...new Set((ctx.computerNames || []).filter(usable))], '<pc>')

  // 5. Steam
  out = out.replace(STEAM_ID, '<steamid>').replace(STEAM_ID3, '<steamid>').replace(STEAM_ID2, '<steamid>')
  out = cutWords(out, [...new Set((ctx.steamNames || []).filter(usable))].sort((a, b) => b.length - a.length), '<steam name>')

  // 6. addresses
  out = ipv4(out)
  out = ipv6(out)
  return out
}

// A scrubber bound to one context (the main side builds the context once per report)
export function makeScrubber(ctx: ScrubContext): (text: string) => string {
  return (text: string) => scrubText(text, ctx)
}
