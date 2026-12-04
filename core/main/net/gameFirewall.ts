// "Allow the server through the firewall" for any game: the game says which programs and UDP
// and TCP ports its servers use (GameMain.firewallEntries), the core keeps one Windows Firewall rule
// per game (firewallRuleName) and changes it with one admin prompt. Linux has no one firewall
// every distro uses, so there the window just shows the ports to open.

import { ipcMain } from 'electron'
import { GAME_MAINS } from '../../../games/main'
import { gameById } from '../../../games/index'
import { contextFor, controllerOf } from '../games'
import { localOnlyPorts, withoutLocalOnly } from '../../../shared/net/ports'
import { IS_WINDOWS } from '../platform/index'
import { firewallScript, firewallRemoveScript, firewallState, type FirewallEntry } from '../platform/winScripts'
import { cachedFirewallRules, forgetFirewallRules, runElevated, firewallRuleName } from './firewall'

export interface GameFirewallStatus {
  // Windows Firewall rules can be read and changed here
  supported: boolean
  entries: FirewallEntry[]
  // every server's ports are open for its program
  upToDate: boolean
  anyRule: boolean
  // null: couldn't read the rules
  readable: boolean
  rule: string
}

// The game's entries without any port it marked local-only (an admin API: Palworld's REST
// port), in its descriptor or on one of its servers: those are never opened, whatever the
// entries say
async function entriesOf(gameId: unknown): Promise<{ name: string; entries: FirewallEntry[] }> {
  const game = typeof gameId === 'string' ? gameById(gameId) : undefined
  const main = GAME_MAINS.find(g => g.id === gameId)
  if (!game || !main) throw new Error("That game isn't set up here.")
  const entries = (main.firewallEntries?.(contextFor(main.id)) || []).filter(e => e.program && ((e.ports || []).length || (e.tcpPorts || []).length))
  const profiles = await controllerOf(main)?.profiles().catch(() => []) || []
  const local = [...localOnlyPorts(game.server?.defaultPorts), ...profiles.flatMap(p => localOnlyPorts(p.ports))]
  const safe = withoutLocalOnly(entries, local)
  if (safe.removed.length) contextFor(main.id).log.warn(`Firewall: left out local-only port(s) ${safe.removed.join(', ')}`)
  return { name: game.name, entries: safe.entries }
}

export async function gameFirewallStatus(gameId: unknown): Promise<GameFirewallStatus> {
  const { name, entries } = await entriesOf(gameId)
  const rule = firewallRuleName(name)
  if (!IS_WINDOWS) return { supported: false, entries, upToDate: false, anyRule: false, readable: false, rule }
  const rules = await cachedFirewallRules([rule])
  if (!rules) return { supported: true, entries, upToDate: false, anyRule: false, readable: false, rule }
  const st = firewallState(entries, rules, rule)
  return { supported: true, entries, upToDate: st.upToDate, anyRule: st.anyRule, readable: true, rule }
}

export function setupGameFirewallHandlers() {
  ipcMain.handle('hub:firewall:status', async (_e, gameId: unknown) => {
    try { return { success: true, ...(await gameFirewallStatus(gameId)) } } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  // one admin prompt: the game's rule is replaced by one that covers every server it has now
  ipcMain.handle('hub:firewall:allow', async (_e, gameId: unknown) => {
    try {
      if (!IS_WINDOWS) return { success: false, message: 'Open the ports in your own firewall (the list is on the screen).' }
      const { name, entries } = await entriesOf(gameId)
      if (!entries.length) return { success: false, message: 'Install a server first.' }
      const err = await runElevated(firewallScript(entries, firewallRuleName(name)))
      forgetFirewallRules()
      if (err) return { success: false, message: "Windows didn't change the firewall (the admin prompt was cancelled or failed)." }
      return { success: true, ...(await gameFirewallStatus(gameId)) }
    } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  ipcMain.handle('hub:firewall:remove', async (_e, gameId: unknown) => {
    try {
      if (!IS_WINDOWS) return { success: false, message: 'Nothing to remove on this system.' }
      const { name } = await entriesOf(gameId)
      const err = await runElevated(firewallRemoveScript(firewallRuleName(name)))
      forgetFirewallRules()
      if (err) return { success: false, message: "Windows didn't change the firewall." }
      return { success: true, ...(await gameFirewallStatus(gameId)) }
    } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
}
