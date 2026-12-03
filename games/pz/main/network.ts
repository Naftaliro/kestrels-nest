import { ipcMain } from './ipc'
import { execFile } from 'child_process'
import { join } from 'path'
import { existsSync } from 'fs'
import { checkUpnp } from '../../../core/main/net/upnp'
import { cachedFirewallRules, forgetFirewallRules, runElevated, firewallRuleName } from '../../../core/main/net/firewall'

export { checkUpnp }

// this game's own rule, next to any other game's
const RULE = firewallRuleName('Project Zomboid')
import { listProfiles } from './profileManager'
import { loadSettings } from './appSettings'
import { firewallScript, firewallRemoveScript, firewallState, OLD_FIREWALL_RULE, type FirewallEntry } from '../../../core/main/platform/winScripts'
import { facts } from '../../../core/main/platform/index'

// ── Windows Firewall ─────────────────────────────────────────────────────────
export function javaPath(serverInstallPath: string): string {
  return join(serverInstallPath, 'jre64', 'bin', 'java.exe')
}

// What the rule has to open: each server install's java.exe with the DefaultPort and
// UDPPort of every server profile using it. Before any server exists (setup), the
// install that's being set up with the default ports
function neededFirewall(serverInstallPath?: string): FirewallEntry[] {
  const byProgram = new Map<string, FirewallEntry>()
  const add = (install: string | undefined, ports: number[]) => {
    if (!install) return
    const program = javaPath(install)
    if (!existsSync(program)) return
    const key = program.toLowerCase()
    if (!byProgram.has(key)) byProgram.set(key, { program, ports: [] })
    byProgram.get(key)!.ports.push(...ports)
  }
  for (const p of listProfiles()) add(p.serverInstallPath, [p.port, p.udpPort || p.port + 1])
  const fallback = serverInstallPath || loadSettings().serverInstallPath
  if (fallback && !byProgram.has(javaPath(fallback).toLowerCase())) add(fallback, [16261, 16262])
  return [...byProgram.values()]
}

// The game ports of every server (UDP), or the default ones before there's a server
function gamePorts(): number[] {
  const ports = listProfiles().flatMap(p => [p.port, p.udpPort || p.port + 1])
  return [...new Set(ports.length ? ports : [16261, 16262])].sort((a, b) => a - b)
}

export async function firewallStatus(serverInstallPath?: string) {
  // Linux: no rule of the app's own (that takes root). Desktop Linux usually lets the server
  // through anyway, and App settings shows the command for ufw and firewalld. Never nags
  if (!facts.firewallHelper) {
    return { exists: true, upToDate: true, oldRule: false, anyRule: false, ports: gamePorts(), unknown: true, unsupported: true }
  }
  const needed = neededFirewall(serverInstallPath)
  const rules = await cachedFirewallRules([RULE, OLD_FIREWALL_RULE])
  // couldn't ask Windows: don't nag about the firewall over that
  if (!rules) return { exists: true, upToDate: true, oldRule: false, anyRule: false, ports: [] as number[], unknown: true, unsupported: false }
  const state = firewallState(needed, rules, RULE)
  return { exists: state.upToDate, ...state, ports: [...new Set(needed.flatMap(e => e.ports))].sort((a, b) => a - b), unknown: false, unsupported: false }
}

// true when every server's game ports are allowed through (the pre-start check and diagnostics)
export async function firewallRuleExists(): Promise<boolean> {
  return (await firewallStatus()).exists
}

// Allows the server's game ports (UDP only) for every server install, replacing the
// older rule that opened every port including RCON. One admin prompt.
const NO_FIREWALL_HELPER = "The app can't change the firewall here. If you use one, App settings shows the command that opens the server's ports."

export async function addFirewallRule(serverInstallPath: string): Promise<{ success: boolean; message?: string }> {
  if (!facts.firewallHelper) return { success: false, message: NO_FIREWALL_HELPER }
  if (!existsSync(javaPath(serverInstallPath))) return { success: false, message: "The server isn't installed yet." }
  const err = await runElevated(firewallScript(neededFirewall(serverInstallPath), RULE))
  forgetFirewallRules()
  if ((await firewallStatus(serverInstallPath)).upToDate) return { success: true }
  return { success: false, message: err ? 'You said no to the permission prompt.' : "Windows didn't add the rule." }
}

// Takes our rules back out (the old one too). One admin prompt.
export async function removeFirewallRule(): Promise<{ success: boolean; message?: string }> {
  if (!facts.firewallHelper) return { success: false, message: NO_FIREWALL_HELPER }
  const err = await runElevated(firewallRemoveScript(RULE))
  forgetFirewallRules()
  if (!(await firewallStatus()).anyRule) return { success: true }
  return { success: false, message: err ? 'You said no to the permission prompt.' : "Windows didn't remove the rule." }
}

export function setupNetworkHandlers() {
  ipcMain.handle('network:checkUpnp', async (_event, port: number, publicIp: string | null) => checkUpnp(port, publicIp))
  ipcMain.handle('network:firewallStatus', async () => firewallStatus())
  ipcMain.handle('network:addFirewallRule', async (_event, serverInstallPath: string) => addFirewallRule(serverInstallPath))
  ipcMain.handle('network:removeFirewallRule', async () => removeFirewallRule())
}
