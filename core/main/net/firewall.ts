// Windows Firewall: reading the app's rules (no admin) and changing them (one admin prompt
// through a .cmd the app writes fresh). The rule text itself is in platform/winScripts.ts.
// Each game has a rule name of its own (firewallRuleName), so one game updating its rules
// never takes another game's away.

import { app } from 'electron'
import { execFile } from 'child_process'
import { join } from 'path'
import { writeFileSync, mkdtempSync, rmSync } from 'fs'
import { firewallQueryScript, psJson, type FirewallRuleInfo } from '../platform/winScripts'
import { BRAND } from '../../../shared/brand'

export function firewallRuleName(gameName: string): string {
  return `${BRAND.shortName} - ${gameName} server`
}

function readFirewallRules(names: string[]): Promise<FirewallRuleInfo[] | null> {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', firewallQueryScript(names)], { windowsHide: true, timeout: 20000 }, (err, stdout) => {
      if (err) return resolve(null)
      try { resolve(psJson(stdout) as FirewallRuleInfo[]) } catch { resolve(null) }
    })
  })
}

// Asking Windows starts PowerShell, which takes about a second, and the rules only change
// when the app adds or removes them. So the answer is kept for a minute (and calls that
// come in at the same time share one PowerShell). What the servers need is worked out
// fresh every time, so a changed port still shows up right away
const rulesCache = new Map<string, { at: number; rules: Promise<FirewallRuleInfo[] | null> }>()
export function cachedFirewallRules(names: string[]): Promise<FirewallRuleInfo[] | null> {
  const key = names.join('|')
  const hit = rulesCache.get(key)
  if (hit && Date.now() - hit.at <= 60_000) return hit.rules
  const fresh = { at: Date.now(), rules: readFirewallRules(names) }
  rulesCache.set(key, fresh)
  return fresh.rules
}

export function forgetFirewallRules() {
  rulesCache.clear()
}

// Runs a .cmd as admin, so Windows shows one "Allow" prompt. The netsh commands go in a
// small file so there's no quoting soup between powershell and cmd.
// The file goes in a new folder of its own with a name nobody can guess beforehand, and is
// made fresh (never written into one that's already there), so nothing else gets run as admin
export function runElevated(script: string): Promise<Error | null> {
  const dir = mkdtempSync(join(app.getPath('temp'), 'app-firewall-'))
  const path = join(dir, 'app-firewall.cmd')
  writeFileSync(path, script, { flag: 'wx' })
  const ps = `try { Start-Process -FilePath cmd.exe -ArgumentList '/c','"${path.replace(/'/g, "''")}"' -Verb RunAs -Wait -WindowStyle Hidden; exit 0 } catch { exit 5 }`
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 120000 }, (err) => {
      try { rmSync(dir, { recursive: true, force: true }) } catch { /* already gone */ }
      resolve(err)
    })
  })
}

