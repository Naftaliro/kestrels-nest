// "Report a problem" (docs/ARCHITECTURE.md): builds the report the person sees, copies or
// saves it. Everything that goes out passes through the one scrubber
// (shared/report/scrub.ts) with a context built here: every secret value the app knows, the
// home folder, the user and computer names, the Steam names on this PC.
// Nothing is ever sent anywhere: the window shows the text, the person copies it, saves it,
// or opens a prefilled GitHub issue in their browser.

import { app, BrowserWindow, clipboard, dialog, ipcMain, safeStorage } from 'electron'
import os from 'os'
import { readFileSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { IS_WINDOWS, platform } from '../platform/index'
import { gameById } from '../../../games/index'
import type { GameSummary } from '../../../shared/games/types'
import { scrubText, type ScrubContext } from '../../../shared/report/scrub'
import { composeReport, reportTitle, reportFileName, cleanWhat, APP_LOG_LINES, SERVER_LOG_LINES, type ReportFacts } from '../../../shared/report/report'
import { parseVdf, vdfGet, type VdfObject } from '../../../shared/steam/vdf'
import { isFlatpakSteam, libraryFolders } from '../steam/locations'
import { realFs } from '../steam/realFs'
import { createSecretStore, electronCipher, allSecretValues } from '../security/secrets'
import { loadCoreSettings } from '../settings'
import { userDataDir } from '../paths'
import { isHeadless } from '../remote/headless'
import { recentAppErrors } from '../diagnostics'
import { recentAppLog, recentServerLines } from './recentLines'
import { desktopName, gameLines, linuxDistro, linuxPackage, windowsName } from './systemFacts'
import { errorText } from '../../../shared/errorText'

export interface ReportDeps {
  // every secret value the app keeps for the games (stores, server profiles) and webhook links
  knownSecrets(): string[]
  detections(): Promise<GameSummary[]>
  // a game's diagnostics section and the values to scrub (null: none)
  diagnosticsOf(gameId: string): Promise<{ lines: string[]; secrets: string[] } | null>
  gameIds(): string[]
  servers(gameId: string): Promise<Array<{ id: string; name: string; state?: string }>>
  window(): BrowserWindow | null
}

export interface ReportOptions { gameId?: string | null; serverId?: string | null; what?: string; includeDiagnostics?: boolean }

const MAX_TEXT = 1024 * 1024
const GAME_TIMEOUT_MS = 8000

let deps: ReportDeps | null = null

const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>(r => { const t = setTimeout(() => r(fallback), ms); (t as { unref?: () => void }).unref?.() })])

const readText = (file: string): string => { try { return readFileSync(file, 'utf-8') } catch { return '' } }

// ── what to scrub ───────────────────────────────────────────────────────────

function storeValues(file: string): string[] {
  try { return allSecretValues(createSecretStore(file, electronCipher(safeStorage))) } catch { return [] }
}

// the headless pairing code, while one is waiting (pairing-code.txt: "ABCD-EFGH\n...")
function pairingCode(): string[] {
  const first = readText(join(userDataDir(), 'remote', 'pairing-code.txt')).split('\n')[0].trim()
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(first) ? [first, first.replace('-', '')] : []
}

// account and profile names from Steam's loginusers.vdf on this PC
async function steamNames(): Promise<string[]> {
  const roots = await platform.steamRoots().catch(() => [] as string[])
  const names: string[] = []
  for (const r of roots) {
    const text = readText(join(r, 'config', 'loginusers.vdf'))
    if (!text) continue
    try {
      const users = vdfGet(parseVdf(text), 'users')
      if (!users || typeof users !== 'string' && typeof users !== 'object') continue
      for (const u of Object.values(users as VdfObject)) {
        if (typeof u !== 'object') continue
        for (const k of ['AccountName', 'PersonaName']) { const v = vdfGet(u, k); if (typeof v === 'string' && v.trim()) names.push(v.trim()) }
      }
    } catch { /* a damaged file: nothing from it */ }
  }
  return names
}

function people(): Omit<ScrubContext, 'secrets' | 'steamNames'> {
  let user = ''
  try { user = os.userInfo().username } catch { /* no passwd entry */ }
  const env = process.env
  return {
    homes: [os.homedir(), env.HOME, env.USERPROFILE].filter((h): h is string => !!h),
    users: [user, env.USER, env.USERNAME, env.LOGNAME].filter((u): u is string => !!u),
    computerNames: [os.hostname(), env.COMPUTERNAME, env.HOSTNAME].filter((h): h is string => !!h),
  }
}

let ctxCache: { at: number; ctx: ScrubContext } | null = null

// Everything the scrubber needs. Every game's diagnostics are asked too (some only know a
// password by reading the game's own config file), so a line in the app log about another
// game is scrubbed as well. Kept 20 s: building and then copying is one report
export async function scrubContext(extra: string[] = []): Promise<ScrubContext> {
  if (!ctxCache || Date.now() - ctxCache.at > 20_000) {
    const d = deps
    const secrets: string[] = []
    if (d) {
      try { secrets.push(...d.knownSecrets()) } catch { /* below */ }
      const parts = await Promise.all(d.gameIds().map(id => withTimeout(d.diagnosticsOf(id), GAME_TIMEOUT_MS, null)))
      for (const p of parts) if (p) secrets.push(...p.secrets)
    }
    secrets.push(...storeValues(join(userDataDir(), 'secrets.json')))
    secrets.push(...storeValues(join(userDataDir(), 'remote-hosts', 'secrets.json')))
    const key = loadCoreSettings().steamApiKey
    if (key) secrets.push(key)
    secrets.push(...pairingCode())
    ctxCache = { at: Date.now(), ctx: { ...people(), secrets, steamNames: await steamNames() } }
  }
  return extra.length ? { ...ctxCache.ctx, secrets: [...(ctxCache.ctx.secrets || []), ...extra] } : ctxCache.ctx
}

// the scrubber for anything else leaving the app ("Copy diagnostics")
export async function scrubForReport(text: string, extra: string[] = []): Promise<string> {
  return scrubText(text, await scrubContext(extra))
}

// ── facts ───────────────────────────────────────────────────────────────────

async function steamFact(): Promise<string> {
  const roots = await platform.steamRoots().catch(() => [] as string[])
  if (!roots.length) return 'not found'
  let libs = 0
  try { libs = libraryFolders(roots, realFs).length } catch { /* still found */ }
  const kinds = [...new Set(roots.map(r => (isFlatpakSteam(r) ? 'Flatpak' : /\/snap\//.test(r) ? 'Snap' : '')).filter(Boolean))]
  return `found (${libs} ${libs === 1 ? 'library' : 'libraries'}${kinds.length ? `, ${kinds.join(', ')}` : ''})`
}

async function facts(includeGames: boolean): Promise<ReportFacts> {
  const osRelease = IS_WINDOWS ? '' : readText('/etc/os-release')
  const out: ReportFacts = {
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    system: IS_WINDOWS ? windowsName(os.release(), os.arch()) : `Linux ${os.release()}, ${os.arch()}`,
    mode: isHeadless() ? 'headless (no window)' : 'desktop app',
    steam: '',
    games: [],
  }
  if (!IS_WINDOWS) {
    out.linux = {
      distro: linuxDistro(osRelease, os.release(), os.arch()),
      desktop: desktopName(process.env),
      package: linuxPackage({ env: process.env, packaged: app.isPackaged, execPath: process.execPath, osRelease }),
    }
  }
  if (includeGames && deps) {
    out.steam = await steamFact()
    const found = await withTimeout(deps.detections(), GAME_TIMEOUT_MS, [] as GameSummary[])
    out.games = gameLines(found, id => gameById(id)?.name || id)
  }
  return out
}

// ── the report ──────────────────────────────────────────────────────────────

export interface BuiltReport { text: string; title: string; fileName: string }

export async function buildReport(o: ReportOptions): Promise<BuiltReport> {
  const d = deps
  const include = o.includeDiagnostics !== false
  const game = typeof o.gameId === 'string' && gameById(o.gameId) ? { id: o.gameId, name: gameById(o.gameId)!.name } : null
  let server: { id: string; name: string; state?: string } | null = null
  if (game && d && typeof o.serverId === 'string' && o.serverId) {
    const list = await withTimeout(d.servers(game.id), GAME_TIMEOUT_MS, [])
    server = list.find(s => s.id === o.serverId) || null
  }
  const what = cleanWhat(o.what)
  console.log(`[report] putting a report together${game ? ` about ${game.name}` : ''}${include ? '' : ' (no diagnostics)'}`)
  const extra: string[] = []
  let gameSection: string[] = []
  if (include && game && d) {
    const part = await withTimeout(d.diagnosticsOf(game.id).then(p => p || { lines: [], secrets: [] }), GAME_TIMEOUT_MS, { lines: [`(${game.name} didn't answer in time)`], secrets: [] })
    gameSection = part.lines
    extra.push(...part.secrets)
  }
  const at = Date.now()
  const text = composeReport({
    what, game, server, includeDiagnostics: include, facts: await facts(include), gameSection,
    ...(include ? {
      appLog: recentAppLog(APP_LOG_LINES),
      errors: recentAppErrors(),
      ...(server && game ? { serverLog: recentServerLines(game.id, server.id, SERVER_LOG_LINES) } : {}),
    } : {}),
    generatedAt: at,
  })
  const ctx = await scrubContext(extra)
  return { text: scrubText(text, ctx), title: scrubText(reportTitle(what, game?.name), ctx), fileName: reportFileName(at) }
}

const ok = <T extends object>(v: T) => ({ success: true as const, ...v })
const fail = (e: unknown) => ({ success: false as const, message: errorText(e) })

export function setupReportHandlers(d: ReportDeps) {
  deps = d

  // the report's text, scrubbed (the window shows it under "See what's included")
  ipcMain.handle('hub:report:build', async (_e, opts: unknown) => {
    try {
      const o = (opts && typeof opts === 'object' ? opts : {}) as ReportOptions
      return ok(await buildReport({ gameId: o.gameId ?? null, serverId: o.serverId ?? null, what: typeof o.what === 'string' ? o.what : '', includeDiagnostics: o.includeDiagnostics !== false }))
    } catch (e) { return fail(e) }
  })

  // onto this PC's clipboard (scrubbed once more: the text came back from the window)
  ipcMain.handle('hub:report:copy', async (_e, text: unknown) => {
    try {
      if (typeof text !== 'string' || !text.trim()) throw new Error('There is no report to copy yet.')
      await clipboard.writeText(await scrubForReport(text.slice(0, MAX_TEXT)))
      return ok({})
    } catch (e) { return fail(e) }
  })

  // a .md or .txt file wherever the person picks
  ipcMain.handle('hub:report:save', async (_e, text: unknown, fileName: unknown) => {
    try {
      if (typeof text !== 'string' || !text.trim()) throw new Error('There is no report to save yet.')
      const name = typeof fileName === 'string' && /^[\w.-]{1,80}\.(md|txt)$/.test(fileName) ? fileName : reportFileName(Date.now())
      const win = d.window()
      const opts = {
        title: 'Save the report',
        defaultPath: join(app.getPath('documents'), name),
        filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] }],
      }
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return ok({ saved: false })
      writeFileSync(r.filePath, await scrubForReport(text.slice(0, MAX_TEXT)), 'utf-8')
      return ok({ saved: true, name: basename(r.filePath) })
    } catch (e) { return fail(e) }
  })
}
