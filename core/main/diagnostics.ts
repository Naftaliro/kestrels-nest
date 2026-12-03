// "Copy diagnostics": one paste-able report so a friend saying "it doesn't work" turns into
// something fixable. The core writes the app part (versions, OS, playit, errors); each game
// adds a section of its own (GameMain.diagnostics) and the values to hide. The whole report
// is scrubbed before it's copied: it gets pasted into public issues, so passwords, public
// IPs, Steam IDs and the user's name come out.

import { app, clipboard, ipcMain } from 'electron'
import os from 'os'
import { readFileSync } from 'fs'
import { IS_WINDOWS, platform } from './platform/index'
import { getPlayitState } from './net/playit'
import { parseOsRelease } from '../../shared/platform'
import { BRAND } from '../../shared/brand'

const appErrors: Array<{ at: number; where: string; message: string }> = []

export function recordAppError(where: string, err: unknown) {
  const message = err instanceof Error ? `${err.message}\n${err.stack || ''}` : String(err)
  appErrors.push({ at: Date.now(), where, message: message.slice(0, 2000) })
  if (appErrors.length > 10) appErrors.shift()
}

const isPrivateIp = (ip: string) =>
  /^(10\.|127\.|192\.168\.|169\.254\.|0\.)/.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function scrub(text: string, hidden: string[], user = os.userInfo().username): string {
  let out = text
  // short values like "1" would scrub half the report; longest first so a password that
  // contains another one goes as a whole
  const values = [...new Set(hidden)].filter(s => s && s.length >= 4).sort((a, b) => b.length - a.length)
  for (const s of values) out = out.split(s).join('<password>')
  if (user) out = out.replace(new RegExp(`(\\\\Users\\\\|/Users/|/home/)${escapeRe(user)}`, 'gi'), '$1<user>')
  out = out.replace(/\b7656119\d{10}\b/g, '<steamid>')
  // game versions look like IPs too (42.12.3.1), keep anything labelled as a version
  out = out.replace(/\b(\d{1,3}\.){3}\d{1,3}\b/g, (ip, _octet, offset: number, all: string) =>
    isPrivateIp(ip) || /(version|build|v)[\s:=]*$/i.test(all.slice(Math.max(0, offset - 12), offset)) ? ip : '<public ip>')
  return out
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

export async function buildDiagnostics(games: GameSection[]): Promise<string> {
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

  return scrub(lines.join('\n'), hidden)
}

export function setupDiagnosticsHandlers(games: () => GameSection[]) {
  process.on('uncaughtExceptionMonitor', err => recordAppError('main', err))
  process.on('unhandledRejection', err => recordAppError('main (promise)', err))

  ipcMain.on('diagnostics:reportError', (_event, where: unknown, message: unknown) => recordAppError(String(where).slice(0, 200), String(message)))
  ipcMain.handle('diagnostics:copy', async () => {
    const text = await buildDiagnostics(games())
    // returns a promise since Electron 44, a failed copy would otherwise go unnoticed
    await clipboard.writeText(text)
    return text
  })
}
