// Headless mode's start, CLI and stop, the Electron side (docs/HEADLESS.md). main.ts calls
// earlyHeadless() before anything else is set up, runHeadlessCli() for --pair/--list-devices/
// --revoke (which exit), and startHeadless() once the app's IPC is registered. Without
// --headless (and friends) none of this runs and the desktop app is exactly as before.

import { app, ipcMain } from 'electron'
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, existsSync } from 'fs'
import { X509Certificate } from 'crypto'
import { hostname, networkInterfaces } from 'os'
import { join } from 'path'
import { BRAND } from '../../../shared/brand'
import { HOST_OS } from '../platform/index'
import { insideRoots, isInside, localPath } from '../security/allowedPaths'
import { loadOrMakeCert } from './cert'
import { formatCode, roleLabel, DeviceStore } from './devices'
import { allowedHosts } from './httpGuard'
import { needsHeadlessRelaunch, parseHeadless, secondSignal, USAGE, type HeadlessOptions } from './options'
import { RemoteServer } from './server'
import { remoteDecision, ruleFor, type GuardContext } from './channels'
import { redactForRemote, secretList } from './redact'
import { dispatcher, setRemoteSink, tapIpc, tappedChannels, type IpcMainLike } from './bridge'
import { quitPlan } from '../quitPlan'
import { enableServerScopes } from '../process/systemdScope'

let headlessOn = false
// true in a headless run (the tray, desktop notifications and the window stay off)
export function isHeadless(): boolean {
  return headlessOn
}

function remoteDir(): string {
  return join(app.getPath('userData'), 'remote')
}

// ── the log: the terminal (journald under systemd) and <userData>/remote/headless.log ──

let logFile: string | null = null
export function headlessLog(line: string): void {
  const stamped = `${new Date().toISOString()} ${line}`
  console.log(`[headless] ${stamped}`)
  if (!logFile) return
  try {
    try { if (statSync(logFile).size > 5 * 1024 * 1024) renameSync(logFile, `${logFile}.1`) } catch { /* not there yet */ }
    appendFileSync(logFile, `${stamped}\n`, { mode: 0o600 })
  } catch { /* the terminal still has it */ }
}

function say(text: string) {
  process.stdout.write(`${text}\n`)
}

// Before anything else in main.ts. Null for the desktop app. Exits on a bad command line, and
// on Linux restarts the process once with the headless display backend (options.ts)
export function earlyHeadless(argv: readonly string[]): HeadlessOptions | null {
  const parsed = parseHeadless(argv)
  if (!parsed) return null
  if (argv.includes('--help') || argv.includes('-h')) { say(USAGE); process.exit(0) }
  if (!parsed.ok) { process.stderr.write(`${parsed.error}\n\n${USAGE}\n`); process.exit(2) }
  if (needsHeadlessRelaunch(argv, process.platform)) {
    const execve = (process as unknown as { execve?: (file: string, args: string[], env: NodeJS.ProcessEnv) => never }).execve
    if (typeof execve !== 'function') { process.stderr.write('Start it again with --ozone-platform=headless added.\n'); process.exit(2) }
    execve.call(process, process.execPath, [process.execPath, ...argv.slice(1), '--ozone-platform=headless'], process.env)
  }
  headlessOn = parsed.options.command === 'serve'
  if (headlessOn) {
    // every handler the app registers from here on is reachable by the bridge (bridge.ts)
    tapIpc(ipcMain as unknown as IpcMainLike)
    app.disableHardwareAcceleration()
    // Linux: game servers in systemd scopes of their own, not in the one Chromium may move the
    // app into (review O3). Now, so the app's own unit is known before that move
    enableServerScopes(headlessLog)
  }
  return parsed.options
}

// --pair, --list-devices, --revoke: work on <userData>/remote/devices.json, also while a
// headless copy is running (it reads the file on every request), then exit
export function runHeadlessCli(o: HeadlessOptions): never {
  const store = new DeviceStore(remoteDir())
  try {
    if (o.command === 'pair') {
      const c = store.newPairingCode(undefined, o.role || 'full')
      say(`Pairing code: ${formatCode(c.code)}  (one device, ${roleLabel(c.role)}, valid until ${new Date(c.expiresAt).toLocaleTimeString()})`)
      say(`Also in ${store.codeFile}`)
      const fp = certFingerprint()
      if (fp) say(`The certificate's SHA-256 fingerprint (check it in the browser before pairing):\n  ${fp}`)
    } else if (o.command === 'list') {
      const list = store.list()
      if (!list.length) say('No paired devices. Make a code with --pair.')
      for (const d of list) say(`${d.id}  ${d.name.padEnd(24)}  ${roleLabel(d.role).padEnd(11)}  paired ${new Date(d.createdAt).toLocaleString()}  last seen ${new Date(d.lastSeenAt).toLocaleString()}${d.lastIp ? ` from ${d.lastIp}` : ''}`)
    } else if (o.command === 'revoke') {
      if (o.revoke === 'all') say(`Removed ${store.revokeAll()} device(s).`)
      else {
        const gone = store.revoke(o.revoke!)
        if (!gone.length) { say(`No single device is called "${o.revoke}". See --list-devices.`); process.exit(1) }
        say(`Removed ${gone[0].name} (${gone[0].id}). Its browser stops working right away.`)
      }
    } else if (o.command === 'set-role') {
      const d = store.setRole(o.target!, o.role || 'full')
      if (!d) { say(`No single device is called "${o.target}". See --list-devices.`); process.exit(1) }
      say(`${d.name} (${d.id}) now has ${roleLabel(d.role)}. Its open browser windows reload within a minute.`)
    }
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : e}\n`)
    process.exit(1)
  }
  process.exit(0)
}

function certFingerprint(): string | null {
  try {
    const f = join(remoteDir(), 'tls', 'cert.pem')
    return existsSync(f) ? new X509Certificate(readFileSync(f, 'utf-8')).fingerprint256 : null
  } catch { return null }
}

function lanAddresses(): string[] {
  const out: string[] = []
  for (const list of Object.values(networkInterfaces())) for (const a of list || []) if (!a.internal) out.push(a.address.replace(/%.*$/, ''))
  return out
}

export interface HeadlessDeps {
  // the built window (dist/)
  staticDir: string
  // every folder a game already knows (its allowedFolders), for the guarded channels
  knownFolders(gameId: string): string[]
  // every secret value the app keeps (game passwords, webhook links): never sent to a browser
  secretValues(): string[]
}

// the secrets list is read again at most every few seconds (events can come many a second)
function cachedSecrets(read: () => string[]): () => string[] {
  let at = 0
  let list: string[] = []
  return () => {
    if (Date.now() - at > 5_000) {
      try { list = secretList(read()) } catch { /* keep the last list */ }
      at = Date.now()
    }
    return list
  }
}

let server: RemoteServer | null = null

export async function startHeadless(o: HeadlessOptions, deps: HeadlessDeps): Promise<void> {
  mkdirSync(remoteDir(), { recursive: true, mode: 0o700 })
  logFile = join(remoteDir(), 'headless.log')
  if (!existsSync(join(deps.staticDir, 'index.html'))) {
    headlessLog(`The window's files aren't there (${deps.staticDir}). In a source checkout, run "npx vite build" first.`)
    app.exit(1)
    return
  }
  const store = new DeviceStore(remoteDir())
  const addresses = o.bind === '0.0.0.0' || o.bind === '::' ? lanAddresses() : [o.bind]
  const host = hostname().toLowerCase()
  const names = [host, `${host}.local`, ...o.allowHosts]
  const tls = o.lan ? loadOrMakeCert(join(remoteDir(), 'tls'), { commonName: host || 'kestrels-nest', dnsNames: ['localhost', ...names], ips: ['127.0.0.1', '::1', ...addresses, ...o.allowHosts.filter(h => /^[\d.]+$|:/.test(h))] }) : undefined

  const os = HOST_OS
  const secrets = cachedSecrets(deps.secretValues)
  const g: GuardContext = {
    knownFolders: id => { try { return deps.knownFolders(id) } catch { return [] } },
    samePath: (a, b) => { const x = localPath(a); const y = localPath(b); return !!x && !!y && isInside(x, y) && isInside(y, x) },
    inside: (p, root) => { const x = localPath(p); return !!x && insideRoots(x, [root]) },
  }
  server = new RemoteServer({
    store,
    dispatch: dispatcher(ipcMain as unknown as IpcMainLike),
    decide: (channel, args, role) => remoteDecision(channel, args, g, role),
    redact: (value, viewOnly) => redactForRemote(value, secrets(), viewOnly),
    staticDir: deps.staticDir,
    os,
    bind: o.bind,
    port: o.port,
    allowedHosts: allowedHosts({ port: o.port, addresses, hostnames: names, lan: o.lan }),
    ...(tls ? { tls } : {}),
    log: headlessLog,
    // the code itself only goes to the browser that asked (and pairing-code.txt), not the log
    onCodeMade: (_code, expiresAt, by, role) => say(`A pairing code (${roleLabel(role)}) was made from "${by.name}" (valid until ${new Date(expiresAt).toLocaleTimeString()})`),
  })
  try {
    await server.start()
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    headlessLog(code === 'EADDRINUSE' ? `Port ${o.port} is already in use. Pick another with --port.` : code === 'EADDRNOTAVAIL' ? `${o.bind} isn't an address of this machine.` : `Couldn't start the web server: ${e instanceof Error ? e.message : e}`)
    app.exit(1)
    return
  }
  setRemoteSink((channel, args) => server?.broadcast(channel, args))

  // fail closed is the bridge's job; this just says out loud when a channel has no rule
  const unclassified = tappedChannels().filter(c => !ruleFor(c))
  if (unclassified.length) headlessLog(`channels with no remote rule (refused): ${unclassified.join(', ')}`)

  const scheme = tls ? 'https' : 'http'
  // link-local IPv6 addresses (fe80::) need a zone id browsers don't take: not worth showing
  const reachable = addresses.filter(a => !/^fe80:/i.test(a))
  const shown = o.lan ? (reachable.length ? reachable : [host]) : [o.bind]
  say('')
  say(`${BRAND.name} is running without a window (${app.getVersion()}).`)
  for (const a of shown) say(`  Open ${scheme}://${a.includes(':') ? `[${a}]` : a}:${o.port} in a browser${o.lan ? '' : ' on this computer'}`)
  if (!o.lan) say('  Only this computer can reach it. Another device: an SSH tunnel (ssh -L), or --lan.')
  else say('  Reachable from your local network. Never forward this port to the internet: use a VPN (Tailscale, WireGuard).')
  if (tls) say(`  Certificate${tls.fresh ? ' (new)' : ''} SHA-256 fingerprint:\n    ${tls.fingerprint}`)
  if (!store.list().length || store.hasPendingCode()) {
    // a code that was waiting keeps the role it was made with (a first code is full access)
    const c = store.newPairingCode(undefined, store.pendingCodeRole() || 'full')
    // a terminal shows the code; a service's output goes to the journal, which can be read by
    // more than this user on some systems, so there it's only in the file (review H3)
    if (process.stdout.isTTY) say(`  Pairing code: ${formatCode(c.code)}  (one device, ${roleLabel(c.role)}, valid 10 minutes; more with kestrels-nest --pair)`)
    else say(`  A pairing code (one device, ${roleLabel(c.role)}, valid 10 minutes) is in ${store.codeFile}`)
  } else say(`  ${store.list().length} paired device(s). Another one: kestrels-nest --pair`)
  say('')
  headlessLog(`listening on ${scheme}://${o.bind.includes(':') ? `[${o.bind}]` : o.bind}:${o.port}`)
  // someone opened the app on this computer while it runs headless: that copy quits (one app
  // at a time), so say where the app is instead
  app.on('second-instance', () => headlessLog(`the app was opened again on this computer; it is running without a window at ${scheme}://${shown[0].includes(":") ? `[${shown[0]}]` : shown[0]}:${o.port}`))
}

export async function stopHeadlessServer(): Promise<void> {
  setRemoteSink(null)
  const s = server
  server = null
  await s?.stop().catch(() => undefined)
}

// Stopping (systemctl stop, Ctrl+C, the machine shutting down): the web server goes first,
// then every server the app runs saves and stops (its own graceful stop, up to 2 minutes), then
// the app quits. With --keep-servers-on-exit, servers that can run on their own keep going and
// the next start finds them again (adoption); the rest still stop. A second signal quits now
export interface Stoppable { profileId: string; detachable: boolean; supervisor: { stop(id: string): Promise<unknown>; release(id: string): void } }

export function handleStopSignals(o: HeadlessOptions, running: () => Stoppable[], quit: () => void = () => app.quit()): void {
  let stopping = false
  const stop = async (sig: string) => {
    if (stopping) {
      if (secondSignal(sig) === 'force') { headlessLog(`${sig} again: quitting now`); app.exit(1) }
      else headlessLog(`${sig} again: still stopping the servers (Ctrl+C twice quits at once)`)
      return
    }
    stopping = true
    headlessLog(`${sig}: stopping`)
    await stopHeadlessServer()
    const plan = quitPlan(running(), o.keepServersOnExit ? 'keep' : 'stop')
    for (const r of plan.keep) { r.supervisor.release(r.profileId); headlessLog(`left running: ${r.profileId}`) }
    if (plan.stop.length) headlessLog(`stopping ${plan.stop.length} server(s)...`)
    const all = Promise.all(plan.stop.map(r => r.supervisor.stop(r.profileId).catch(e => headlessLog(`stop ${r.profileId}: ${e instanceof Error ? e.message : e}`))))
    await Promise.race([all, new Promise(ok => setTimeout(ok, 120_000))])
    headlessLog('bye')
    quit()
  }
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => { void stop(sig) })
}
