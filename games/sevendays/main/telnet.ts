// The server's telnet console over a socket: log in (no password on 127.0.0.1, or the app's
// own one when "admin from other PCs" is on), send one command, collect the lines that follow
// until the answer is complete or it goes quiet. One short connection per command: the
// console also streams the whole server log, so a long-lived session would just pile it up.
// Only ever connects to this PC.

import { Socket } from 'net'
import { COMMANDS, LIST_PLAYERS_END, SAVED_LINE, loginState, parseListPlayers, stripTelnet, takeLines, type TelnetPlayer } from '../shared/telnet'

export interface TelnetTarget {
  port: number
  password?: string
  /** ms for the whole exchange */
  timeoutMs?: number
}

export class TelnetError extends Error {
  constructor(message: string, readonly kind: 'unreachable' | 'refused' | 'timeout' | 'closed') { super(message) }
}

type Done = (line: string, all: string[]) => boolean

// tests swap the socket
let makeSocket: () => Socket = () => new Socket()
export function setSocketFactory(f: () => Socket) { makeSocket = f }

/**
 * Sends one command and resolves with the lines that came after it. `done` says when the answer
 * is complete; without one it waits for `quietMs` of silence. `closes`: the server ends the
 * session (shutdown), which then counts as success.
 */
export function telnetCommand(t: TelnetTarget, command: string, o: { done?: Done; quietMs?: number; closes?: boolean } = {}): Promise<string[]> {
  if (/[\r\n]/.test(command)) return Promise.reject(new Error('One line at a time.'))
  return new Promise((resolve, reject) => {
    const sock = makeSocket()
    const timeoutMs = t.timeoutMs ?? 10_000
    const quietMs = o.quietMs ?? 1500
    let buffer = ''
    let seen: string[] = []
    let phase: 'login' | 'sent' = 'login'
    let passwordSent = false
    const answer: string[] = []
    let quiet: ReturnType<typeof setTimeout> | null = null
    let finished = false
    const finish = (err: Error | null, lines?: string[]) => {
      if (finished) return
      finished = true
      clearTimeout(overall)
      if (quiet) clearTimeout(quiet)
      if (phase === 'sent' && !err) { try { sock.write('exit\r\n') } catch { /* closing anyway */ } }
      sock.destroy()
      if (err) reject(err); else resolve(lines || [])
    }
    const overall = setTimeout(() => finish(phase === 'sent' && !o.done ? null : new TelnetError("The server's admin console didn't answer in time.", 'timeout'), answer), timeoutMs)
    const armQuiet = () => {
      if (o.done) return
      if (quiet) clearTimeout(quiet)
      quiet = setTimeout(() => finish(null, answer), quietMs)
    }
    sock.on('data', (chunk: Buffer) => {
      const r = takeLines(buffer + stripTelnet(new Uint8Array(chunk)))
      buffer = r.rest
      if (phase === 'login') {
        seen = [...seen, ...r.lines].slice(-50)
        const st = loginState(seen, buffer)
        if (st === 'refused') { finish(new TelnetError("The server's admin console refused the app's password.", 'refused')); return }
        if (st === 'password' && !passwordSent) {
          if (!t.password) { finish(new TelnetError("The server's admin console asks for a password the app doesn't have.", 'refused')); return }
          passwordSent = true
          seen = []
          buffer = ''
          sock.write(`${t.password}\r\n`)
          return
        }
        if (st === 'in') {
          phase = 'sent'
          buffer = ''
          sock.write(`${command}\r\n`)
          armQuiet()
        }
        return
      }
      for (const line of r.lines) {
        answer.push(line)
        if (o.done?.(line, answer)) { finish(null, answer); return }
      }
      armQuiet()
    })
    sock.on('error', (e: NodeJS.ErrnoException) => {
      if (o.closes && phase === 'sent') { finish(null, answer); return }
      finish(new TelnetError(e.code === 'ECONNREFUSED' ? "The server's admin console isn't up (yet)." : `The server's admin console: ${e.message}`, e.code === 'ECONNREFUSED' ? 'unreachable' : 'closed'))
    })
    sock.on('close', () => {
      if (o.closes && phase === 'sent') finish(null, answer)
      else finish(phase === 'sent' && !o.done ? null : new TelnetError("The server's admin console closed the connection.", 'closed'), answer)
    })
    sock.connect({ host: '127.0.0.1', port: t.port })
  })
}

export async function listPlayers(t: TelnetTarget): Promise<TelnetPlayer[]> {
  const lines = await telnetCommand(t, COMMANDS.listPlayers, { done: l => LIST_PLAYERS_END.test(l) })
  return parseListPlayers(lines)
}

/** How long a save may take (a big world takes a while); tests shorten it. */
export const timeouts = { saveMs: 60_000 }

/** Asks the world to save; true when the server said it did. */
export async function saveWorld(t: TelnetTarget): Promise<boolean> {
  const lines = await telnetCommand({ ...t, timeoutMs: t.timeoutMs ?? timeouts.saveMs }, COMMANDS.save, { done: l => SAVED_LINE.test(l) })
  return lines.some(l => SAVED_LINE.test(l))
}

export async function say(t: TelnetTarget, message: string): Promise<void> {
  await telnetCommand(t, COMMANDS.say(message), { quietMs: 400 })
}

export async function shutdown(t: TelnetTarget): Promise<void> {
  await telnetCommand({ ...t, timeoutMs: t.timeoutMs ?? 15_000 }, COMMANDS.shutdown, { closes: true, quietMs: 5000 })
}

export async function run(t: TelnetTarget, command: string): Promise<string[]> {
  return telnetCommand(t, command, { quietMs: 800 })
}

/** Waits until the console answers (the server is up enough to be controlled). */
export async function waitForConsole(t: TelnetTarget, o: { timeoutMs: number; signal?: AbortSignal }): Promise<void> {
  const end = Date.now() + o.timeoutMs
  let last: unknown
  while (Date.now() < end) {
    if (o.signal?.aborted) throw new Error('Stopped waiting.')
    try { await telnetCommand({ ...t, timeoutMs: 5000 }, COMMANDS.version, { quietMs: 300 }); return } catch (e) {
      last = e
      if (e instanceof TelnetError && e.kind === 'refused') throw e
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  throw last instanceof Error ? last : new Error("The server's admin console didn't come up.")
}
