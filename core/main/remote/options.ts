// The command line of headless mode (docs/HEADLESS.md "Running it"). No Electron in here.
//
//   kestrels-nest --headless [--port 7979] [--lan | --bind <address>] [--allow-host <name>]...
//                            [--keep-servers-on-exit]
//   kestrels-nest --pair [--view-only]   a pairing code for one more device (also while it runs)
//   kestrels-nest --list-devices
//   kestrels-nest --revoke <device id | name | all>
//   kestrels-nest --set-role <device id | name> --view-only | --full

import { isIP } from 'net'

export const DEFAULT_PORT = 7979

export type HeadlessCommand = 'serve' | 'pair' | 'list' | 'revoke' | 'set-role'

export interface HeadlessOptions {
  command: HeadlessCommand
  port: number
  // where to listen: 127.0.0.1 unless --lan (every address) or --bind
  bind: string
  lan: boolean
  allowHosts: string[]
  keepServersOnExit: boolean
  revoke?: string
  // --pair: what the device that uses the code may do; --set-role: the new role
  role?: 'full' | 'view'
  // --set-role: which device
  target?: string
}

export type ParseResult = { ok: true; options: HeadlessOptions } | { ok: false; error: string } | null

const FLAGS = ['--headless', '--pair', '--list-devices', '--revoke', '--set-role']

// What the command line asks for, null when it's the normal desktop app
export function parseHeadless(argv: readonly string[]): ParseResult {
  const args = argv.slice(1)
  const value = (name: string): { found: boolean; values: string[] } => {
    const values: string[] = []
    let found = false
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === name) { found = true; const v = args[i + 1]; if (v !== undefined && !v.startsWith('--')) { values.push(v); i++ } else values.push('') }
      else if (a.startsWith(`${name}=`)) { found = true; values.push(a.slice(name.length + 1)) }
    }
    return { found, values }
  }
  const has = (name: string) => args.includes(name) || args.some(a => a.startsWith(`${name}=`))
  if (!FLAGS.some(has)) return null

  const command: HeadlessCommand = has('--pair') ? 'pair' : has('--list-devices') ? 'list' : has('--revoke') ? 'revoke' : has('--set-role') ? 'set-role' : 'serve'
  const portArg = value('--port')
  const port = portArg.found ? Number(portArg.values[0]) : DEFAULT_PORT
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { ok: false, error: '--port needs a number from 1024 to 65535.' }

  const bindArg = value('--bind')
  const lanFlag = has('--lan')
  let bind = '127.0.0.1'
  if (bindArg.found) {
    bind = bindArg.values[0]
    if (!isIP(bind)) return { ok: false, error: '--bind needs an IP address of this machine (like 192.168.1.20), or use --lan for all of them.' }
  } else if (lanFlag) bind = '0.0.0.0'
  const loopback = bind === '127.0.0.1' || bind === '::1'
  const lan = !loopback

  const allowHosts = value('--allow-host').values
  const badHost = allowHosts.find(h => !/^[a-z0-9]([a-z0-9-]{0,62})(\.[a-z0-9]([a-z0-9-]{0,62}))*$/i.test(h) && !isIP(h))
  if (badHost !== undefined) return { ok: false, error: `--allow-host "${badHost}" isn't a host name or address.` }
  if (allowHosts.length && !lan) return { ok: false, error: '--allow-host only matters with --lan or --bind (the default listens on this machine only).' }

  const revokeArg = value('--revoke')
  const revoke = revokeArg.values[0]?.trim()
  if (command === 'revoke' && !revoke) return { ok: false, error: '--revoke needs a device id or name (see --list-devices), or "all".' }

  const viewOnly = has('--view-only')
  const full = has('--full')
  if (viewOnly && full) return { ok: false, error: 'A device is either --view-only or --full, not both.' }
  if ((viewOnly || full) && command !== 'pair' && command !== 'set-role') return { ok: false, error: '--view-only and --full go with --pair or --set-role.' }
  if (full && command === 'pair') return { ok: false, error: 'Codes give full access unless you add --view-only; leave --full out.' }
  const target = value('--set-role').values[0]?.trim()
  if (command === 'set-role' && !target) return { ok: false, error: '--set-role needs a device id or name (see --list-devices).' }
  if (command === 'set-role' && !viewOnly && !full) return { ok: false, error: '--set-role needs --view-only or --full.' }
  const roleOpts = command === 'pair' ? { role: viewOnly ? 'view' as const : 'full' as const } : command === 'set-role' ? { role: viewOnly ? 'view' as const : 'full' as const, target } : {}

  return {
    ok: true,
    options: { command, port, bind, lan, allowHosts, keepServersOnExit: has('--keep-servers-on-exit'), ...(command === 'revoke' ? { revoke } : {}), ...roleOpts },
  }
}

// Linux: Chromium picks its display backend before the app's code can change switches, and
// without a display it stops ("Missing X server or $DISPLAY"). Headless runs restart
// themselves once (same process, execve) with --ozone-platform=headless, which needs none.
// Windows has no such step
export function needsHeadlessRelaunch(argv: readonly string[], platform: string): boolean {
  if (platform !== 'linux') return false
  if (!FLAGS.some(f => argv.slice(1).some(a => a === f || a.startsWith(`${f}=`)))) return false
  return !argv.some(a => a.startsWith('--ozone-platform=') || a === '--ozone-platform')
}

export const USAGE = `Kestrel's Nest without a window: game servers keep running, you manage them from a browser.

  kestrels-nest --headless              start (this machine only: http://127.0.0.1:${DEFAULT_PORT})
      --port <n>                        another port (1024-65535)
      --lan                             also reachable from other devices on your network (HTTPS)
      --bind <address>                  listen on one address of this machine only (HTTPS)
      --allow-host <name>               another name the host is reached by (a VPN name), repeatable
      --keep-servers-on-exit            when stopped, leave servers that can run on their own going
  kestrels-nest --pair                  a pairing code for one more device (works while it runs)
      --view-only                       that device can look but not change anything
  kestrels-nest --list-devices          the paired devices and what each may do
  kestrels-nest --revoke <id|name|all>  remove a device (its browser stops working right away)
  kestrels-nest --set-role <id|name> --view-only | --full
                                        change what a paired device may do

Never forward this port to the internet. From outside your home, use a VPN (Tailscale, WireGuard).`

// A signal while already stopping. Only a second Ctrl+C (a person at the terminal) quits at
// once. A repeated SIGTERM is no hurry: systemd sends one to the service and, when the user
// manager itself goes down (shutdown, logout without linger), one more for the scope Chromium
// puts the app in, a millisecond later. Quitting on that would skip saving the worlds; systemd
// still kills after TimeoutStopSec if the stop really hangs
export function secondSignal(sig: string): 'force' | 'ignore' {
  return sig === 'SIGINT' ? 'force' : 'ignore'
}
