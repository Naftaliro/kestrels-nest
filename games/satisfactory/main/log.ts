// The server's output, kept in a file per server (the server itself only prints to stdout
// with -stdout -FullStdOutLogOutput). Written in small batches; the one before is kept as
// server.prev.log.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'fs'
import { dirname } from 'path'

const buffers = new Map<string, { lines: string[]; timer: ReturnType<typeof setTimeout> | null }>()

export function startLog(file: string) {
  flushLog(file)
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file)) {
    const prev = `${file.slice(0, -4)}.prev.log`
    rmSync(prev, { force: true })
    try { renameSync(file, prev) } catch { /* in use */ }
  }
}

export function logLine(file: string, line: string) {
  let b = buffers.get(file)
  if (!b) { b = { lines: [], timer: null }; buffers.set(file, b) }
  b.lines.push(line)
  if (!b.timer) {
    b.timer = setTimeout(() => flushLog(file), 500)
    b.timer.unref?.()
  }
}

export function flushLog(file: string) {
  const b = buffers.get(file)
  if (!b) return
  if (b.timer) clearTimeout(b.timer)
  b.timer = null
  if (!b.lines.length) return
  const text = b.lines.join('\n') + '\n'
  b.lines = []
  try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, text, 'utf-8') } catch { /* disk trouble: the log is best effort */ }
}

export function tailLog(file: string, n: number): string[] {
  flushLog(file)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf-8').split(/\r?\n/).filter(Boolean).slice(-n)
}
