import { knoxImportSummary } from './knoxImport'
import { existsSync, statSync, openSync, readSync, closeSync } from 'fs'
import { loadSettings } from './appSettings'
import { listProfiles } from './profileManager'
import { savedServers } from './client'
import { secretFieldValues } from '../../../shared/games/secrets'
import { serverDiagnostics } from './serverManager'
import { installedBuild } from './steamcmd'
import { firewallRuleExists } from './network'
import { webhookSummary } from '../../../core/main/notify/state'
import { logSummary } from './serverLog'
import { IS_WINDOWS } from '../../../core/main/platform/index'

// Project Zomboid's section of "Copy diagnostics" (the core writes the app part and scrubs
// the whole report): the server install, the firewall rule, and each server with the
// summary of its last log. Secrets: every server's passwords and webhook links.

const SECRET_KEY = /password|token|secret/i

export function pzSecrets(): string[] {
  const found = new Set<string>()
  for (const p of listProfiles()) {
    found.add(p.adminPassword)
    found.add(p.serverPassword)
    if (p.discordWebhook) found.add(p.discordWebhook)
    for (const [key, value] of Object.entries(p.iniSettings || {})) {
      if (SECRET_KEY.test(key) && typeof value === 'string') found.add(value)
    }
  }
  // friends' servers: the join password in each saved pack, the account's password
  try { for (const f of savedServers()) for (const v of secretFieldValues(f)) found.add(v) } catch { /* none saved */ }
  // short values like "1" would scrub half the report
  return [...found].filter(s => s && s.length >= 4).sort((a, b) => b.length - a.length)
}

// What the last start's log says, boiled down (see logSummary). The log is one start's worth
// (it's cleared on every start), a few MB at most; only the last 16 MB are read
function summarizeLog(path: string): string {
  if (!existsSync(path)) return '(no log file yet)'
  const size = statSync(path).size
  const length = Math.min(size, 16 * 1024 * 1024)
  const buf = Buffer.alloc(length)
  const fd = openSync(path, 'r')
  try { readSync(fd, buf, 0, length, size - length) } finally { closeSync(fd) }
  return logSummary(buf.toString('utf-8').split(/\r?\n/)).join('\n')
}

const time = (at: number) => new Date(at).toISOString().replace('T', ' ').slice(0, 19)

export async function pzDiagnostics(): Promise<{ lines: string[]; secrets: string[] }> {
  const settings = loadSettings()
  const lines: string[] = []
  const section = (title: string) => lines.push('', `### ${title}`)
  const build = installedBuild(settings.serverInstallPath)
  lines.push(
    `server install: ${settings.serverInstallPath} (${settings.steamManaged ? 'steam library' : 'steamcmd'}, ${settings.buildVersion}, build ${build.buildId || '?'} on branch ${build.branch})`,
    `ask before server updates: ${settings.askBeforeServerUpdate !== false}`,
    `steamcmd: ${settings.steamcmdDir}`,
    `setup done: ${settings.setupComplete}, advanced mode: ${settings.advancedMode}`,
    `knox launcher: ${knoxImportSummary()}`,
  )
  if (IS_WINDOWS) {
    const firewall = await firewallRuleExists().catch(() => null)
    lines.push(`firewall rule: ${firewall === null ? 'could not check' : firewall ? 'yes' : 'no'}`)
  } else {
    lines.push('firewall rule: not used on linux')
  }

  for (const p of listProfiles()) {
    const d = serverDiagnostics(p.id)
    section(`Server "${p.name}"`)
    lines.push(
      `status: ${d.status}${d.pid ? ` (pid ${d.pid})` : ''}, ${d.players} player(s) online`,
      `build: ${p.buildVersion}, ports: ${p.port}/${p.udpPort}, memory: ${p.memory} MB, launch: ${p.launchMode || 'managed'}`,
      `auto restart: ${p.autoRestart !== false}, restart on mod update: ${p.restartOnModUpdate !== false}, backups: ${p.backupsEnabled !== false} (every ${p.backupEveryMinutes ?? 30} min, limit ${p.backupCapGb ? `${p.backupCapGb} GB` : 'none'}), last run on build ${p.lastRunGame?.buildId || '?'} (${p.lastRunGame?.branch || '?'})`,
      `daily restart: ${p.dailyRestartHour == null ? 'off' : `${p.dailyRestartHour}:00`}`,
      `discord: ${webhookSummary('pz', p.id)}`,
      `last successful start: ${p.lastStarted || 'none yet'}`,
      `mods (${p.mods.length}): ${p.mods.map(m => `${m.workshopId} [${m.modId || '?'}]`).join(', ') || 'none'}`,
    )
    if (d.problems.length) {
      lines.push('recent problems:')
      for (const pr of d.problems) lines.push(`  [${time(pr.at)}] ${pr.hint} -> ${pr.line}`)
    }
    if (d.logPath) {
      let log: string
      try { log = summarizeLog(d.logPath) } catch (e) { log = `(could not read log: ${e instanceof Error ? e.message : e})` }
      lines.push('', `log of the last start (${d.logPath}):`, '```', log, '```')
    }
  }


  return { lines, secrets: pzSecrets() }
}
