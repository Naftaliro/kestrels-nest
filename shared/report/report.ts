// "Report a problem": the report's text (markdown), its title, and the prefilled GitHub issue
// link. Pure (the window uses the link helpers, the main side composes the text); the text
// is scrubbed by the main side (shared/report/scrub.ts) before anyone sees it.
// Nothing here sends anything anywhere: the person copies, saves or opens the link.

import { BRAND } from '../brand'

export interface ReportGameLine {
  name: string
  // "installed (Steam, Proton, build 123)", "not installed", "couldn't check: ..."
  state: string
}

export interface ReportFacts {
  appVersion: string
  electron?: string
  // "Windows 11 (10.0.26100), x64" / "Linux 6.8.0 x64"
  system: string
  // Linux only: distro, desktop (session type), how the app was installed
  linux?: { distro: string; desktop: string; package: string }
  // 'desktop app' or 'headless (no window)'
  mode: string
  // "found (2 libraries, Flatpak)" / "not found"
  steam: string
  games: ReportGameLine[]
}

export interface ReportInput {
  // what the person wrote
  what: string
  game?: { id: string; name: string } | null
  server?: { id: string; name: string; state?: string } | null
  includeDiagnostics: boolean
  facts: ReportFacts
  // the chosen game's diagnostics lines
  gameSection?: string[]
  serverLog?: string[]
  appLog?: string[]
  errors?: string[]
  generatedAt: number
}

export const MAX_WHAT = 4000
export const APP_LOG_LINES = 80
export const SERVER_LOG_LINES = 60

const time = (at: number) => new Date(at).toISOString().replace('T', ' ').slice(0, 16)

// a code fence longer than any run of backticks inside, so a log line can't end it early
function fenced(lines: string[], lang = 'text'): string[] {
  const text = lines.join('\n')
  const longest = Math.max(0, ...(text.match(/`+/g) || []).map(m => m.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return [fence + lang, text, fence]
}

export function cleanWhat(what: unknown): string {
  return String(what ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, MAX_WHAT)
}

// "Valheim: the server stops after a minute" (first line of what happened, kept short)
export function reportTitle(what: string, gameName?: string | null): string {
  const first = cleanWhat(what).split('\n')[0].replace(/\s+/g, ' ').trim()
  const short = first.length > 70 ? `${first.slice(0, 67).trimEnd()}...` : first
  const text = short || 'Problem report'
  return gameName ? `${gameName}: ${text}` : text
}

export function composeReport(r: ReportInput): string {
  const out: string[] = []
  const what = cleanWhat(r.what)
  out.push('## What happened', '', what || '(nothing written)', '')

  out.push('## About this report', '')
  out.push(`- Made by ${BRAND.name} ${r.facts.appVersion} on ${time(r.generatedAt)} UTC`)
  if (r.game) out.push(`- Game: ${r.game.name}`)
  if (r.server) out.push(`- Server: ${r.server.name}${r.server.state ? ` (${r.server.state})` : ''}`)
  out.push('- Passwords, links, codes, addresses, names and folder paths were taken out before this was shown.', '')

  out.push('## App and system', '')
  out.push(`- App: ${r.facts.appVersion}${r.facts.electron ? ` (Electron ${r.facts.electron})` : ''}, ${r.facts.mode}`)
  out.push(`- System: ${r.facts.system}`)
  if (r.facts.linux) {
    out.push(`- Linux: ${r.facts.linux.distro}`)
    out.push(`- Desktop: ${r.facts.linux.desktop}`)
    out.push(`- Installed as: ${r.facts.linux.package}`)
  }
  if (!r.includeDiagnostics) {
    out.push('', '_Diagnostics were left out of this report._')
    return out.join('\n') + '\n'
  }
  out.push(`- Steam: ${r.facts.steam}`, '')

  out.push('## Games found', '')
  for (const g of r.facts.games) out.push(`- ${g.name}: ${g.state}`)
  if (!r.facts.games.length) out.push('- (none checked yet)')
  out.push('')

  if (r.game) {
    out.push(`## ${r.game.name}`, '')
    out.push(...(r.gameSection?.length ? fenced(r.gameSection) : ['(nothing more to say about this game)']), '')
  }
  if (r.server) {
    out.push(`## Server log: ${r.server.name} (last ${SERVER_LOG_LINES} lines)`, '')
    out.push(...(r.serverLog?.length ? fenced(r.serverLog) : ['(no lines since the app started)']), '')
  }
  out.push(`## Recent app log (last ${APP_LOG_LINES} lines)`, '')
  out.push(...(r.appLog?.length ? fenced(r.appLog) : ['(empty)']), '')
  out.push('## Recent errors', '')
  out.push(...(r.errors?.length ? fenced(r.errors) : ['none']), '')
  return out.join('\n')
}

// ── GitHub ──────────────────────────────────────────────────────────────────

// Is the project's page public yet? While BRAND.projectUrl is the placeholder
// (https://github.com/OWNER/...), there's nowhere to open an issue, so the option is hidden.
// The one place that decides it.
export function projectIsPublic(url: string = BRAND.projectUrl): boolean {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/?$/.exec(url)
  if (!m) return false
  return !/^(owner|your-?name|user(name)?|example)$/i.test(m[1])
}

// GitHub turns away very long links (and browsers cut them); stay well under
export const MAX_ISSUE_URL = 7000

export interface IssueLink {
  url: string
  // false: the body only says to paste; the caller puts the whole report on the clipboard
  fullReport: boolean
}

// The prefilled "new issue" link, or null while the project isn't public
// The "What happened" part of a report composeReport made (after scrubbing, so the short issue
// body below never has what the scrubber took out of the report)
export function whatOfReport(report: string): string {
  const m = /^## What happened\n\n([\s\S]*?)\n\n## About this report\n/.exec(report)
  if (!m || m[1] === '(nothing written)') return ''
  return m[1]
}

// what: only for a report that isn't composeReport's; by default it's taken from the report
export function newIssueLink(o: { title: string; report: string; what?: string }, projectUrl: string = BRAND.projectUrl, max = MAX_ISSUE_URL): IssueLink | null {
  if (!projectIsPublic(projectUrl)) return null
  const base = `${projectUrl.replace(/\/$/, '')}/issues/new`
  const link = (body: string) => `${base}?title=${encodeURIComponent(o.title)}&body=${encodeURIComponent(body)}`
  const full = link(o.report)
  if (full.length <= max) return { url: full, fullReport: true }
  let what = cleanWhat(o.what ?? whatOfReport(o.report))
  const note = `<!-- ${BRAND.name} put the full report on your clipboard. Paste it below this line (Ctrl+V). -->\n\n`
  const short = () => `## What happened\n\n${what || '(see the report below)'}\n\n## Report\n\n${note}`
  // a very long description still has to fit: it's cut, the note stays
  while (link(short()).length > max && what.length > 0) what = what.length > 40 ? `${what.slice(0, Math.floor(what.length * 0.8)).trimEnd()}...` : ''
  return { url: link(short()), fullReport: false }
}

// "kestrels-nest-report-2026-12-04.md"
export function reportFileName(at: number, ext: 'md' | 'txt' = 'md'): string {
  return `${BRAND.fileTag}-report-${new Date(at).toISOString().slice(0, 10)}.${ext}`
}
