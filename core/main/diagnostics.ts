// "Copy diagnostics": one paste-able report so a friend saying "it doesn't work" turns into
// something fixable. The core writes the app part (versions, OS, playit, errors); each game
// adds a section of its own (GameMain.diagnostics) and the values to hide. The whole report
// is scrubbed before it's copied: it gets pasted into public issues, so passwords, IPs,
// Steam IDs and the user's name come out (the same scrubber as "Report a problem",
// core/main/report).

import { app, clipboard, ipcMain } from 'electron'
import os from 'os'
import { readFileSync } from 'fs'
import { IS_WINDOWS, platform } from './platform/index'
import { getPlayitState } from './net/playit'
import { parseOsRelease } from '../../shared/platform'
import { BRAND } from '../../shared/brand'
import { scrubText } from '../../shared/report/scrub'

const appErrors: Array<{ at: number; where: string; message: string }> = []

export function recordAppError(where: string, err: unknown) {
  const message = err instanceof Error ? `${err.message}\n${err.stack || ''}` : String(err)
  appErrors.push({ at: Date.now(), where, message: message.slice(0, 2000) })
  if (appErrors.length > 10) appErrors.shift()
}

// the app's last errors, one line each with the time, for the problem report
export function recentAppErrors(): string[] {
  return appErrors.map(e => `[${time(e.at)}] ${e.where}: ${e.message}`)
}

// Scrubbing goes through the one scrubber of "Report a problem" (shared/report/scrub.ts);
// main.ts hands in the version with every secret the app knows. Until then (and in tests):
// the values the games listed, the user's name and home folder
export type ReportScrub = (text: string, extraSecrets: string[]) => Promise<string>
const basicScrub: ReportScrub = async (text, extra) => {
  let user = ''
  try { user = os.userInfo().username } catch { /* no passwd entry */ }
  return scrubText(text, { secrets: extra, homes: [os.homedir()], users: [user] })
}

// "Ubuntu 24.04.1 LTS", from /etc/os-release
function linuxName(): string {
  try { return parseOsRelease(readFileSync('/etc/os-release', 'utf-8')).name || 'unknown' } catch { return 'unknown' }
}

export const time = (at: number) => new Date(at).toISOString().replace('T', ' ').slice(0, 19)

export interface GameSection {
  title: string
  run: () => Promise<{ lines: string[]; secrets: string[] }>
}

export async function buildDiagnostics(games: GameSection[], scrubWith: ReportScrub = basicScrub): Promise<string> {
  const lines: string[] = []
  const hidden: string[] = []
  const section = (title: string) => lines.push('', `## ${title}`)

  lines.push(`# ${BRAND.shortName} diagnostics`, `generated ${time(Date.now())} UTC`)

  section('App')
  lines.push(
    `version: ${app.getVersion()} (electron ${process.versions.electron})`,
    IS_WINDOWS ? `windows: ${os.release()} ${os.arch()}` : `linux: ${linuxName()} (kernel ${os.release()}) ${os.arch()}${process.env.APPIMAGE ? ', AppImage' : ''}`,
    `memory: ${Math.round(os.totalmem() / 1024 ** 3)} GB total, ${Math.round(os.freemem() / 1024 ** 3)} GB free`,
    `cpu: ${os.cpus()[0]?.model || 'unknown'} x${os.cpus().length}`,
  )
  if (!IS_WINDOWS) {
    const missing = await platform.steamCmdMissing().catch(() => null)
    lines.push(`steamcmd libraries: ${missing ? 'missing' : 'ok'}`)
  }

  section('Network')
  try {
    const playit = await getPlayitState()
    lines.push(`playit: ${playit.phase}, ${playit.tunnels.length} tunnel(s)${playit.error ? `, error: ${playit.error}` : ''}`)
    for (const t of playit.tunnels) {
      lines.push(`  tunnel -> ${t.destination}${t.disabled ? ` (disabled: ${t.disabledReason || 'unknown'})` : ''}`)
    }
  } catch (e) {
    lines.push(`playit: could not check (${e instanceof Error ? e.message : e})`)
  }

  for (const g of games) {
    section(g.title)
    try {
      const part = await g.run()
      lines.push(...part.lines)
      hidden.push(...part.secrets)
    } catch (e) {
      lines.push(`(could not check: ${e instanceof Error ? e.message : e})`)
    }
  }

  section('App errors')
  if (appErrors.length === 0) lines.push('none')
  for (const e of appErrors) lines.push(`[${time(e.at)}] ${e.where}: ${e.message}`)

  return scrubWith(lines.join('\n'), hidden)
}

export function setupDiagnosticsHandlers(games: () => GameSection[], scrubWith: ReportScrub = basicScrub) {
  process.on('uncaughtExceptionMonitor', err => recordAppError('main', err))
  process.on('unhandledRejection', err => recordAppError('main (promise)', err))

  ipcMain.on('diagnostics:reportError', (_event, where: unknown, message: unknown) => recordAppError(String(where).slice(0, 200), String(message)))
  ipcMain.handle('diagnostics:copy', async () => {
    const text = await buildDiagnostics(games(), scrubWith)
    // returns a promise since Electron 44, a failed copy would otherwise go unnoticed
    await clipboard.writeText(text)
    return text
  })
}
