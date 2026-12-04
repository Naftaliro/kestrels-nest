// The end of a server's log file (the server writes it itself, -logfile). Unity logs grow
// large: only the last 2 MB are read.

import { closeSync, existsSync, openSync, readSync, statSync } from 'fs'

export function tailLog(file: string, n: number, maxBytes = 2 * 1024 * 1024): string[] {
  if (!existsSync(file)) return []
  const size = statSync(file).size
  const start = Math.max(0, size - maxBytes)
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(size - start)
    readSync(fd, buf, 0, buf.length, start)
    const lines = buf.toString('utf-8').split(/\r?\n/).filter(l => l.trim())
    if (start > 0) lines.shift()
    return lines.slice(-n)
  } finally {
    closeSync(fd)
  }
}
