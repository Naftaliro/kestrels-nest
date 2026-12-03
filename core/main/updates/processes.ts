// Which of some programs are running right now, by name: how the app notices a game it
// started through Steam is still up, and when it quit (a game started by Steam isn't the
// app's child, so there's no exit event). Read-only: nothing here stops anything.

import { execFile } from 'child_process'
import { readdirSync, readFileSync, readlinkSync } from 'fs'
import { basename } from 'path'

// tasklist /FO CSV /NH: "valheim.exe","1234","Console","1","1,234,567 K"
export function parseTasklistCsv(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)"/)
    if (m) out.push(m[1])
  }
  return out
}

// names compared without case, and Linux's 15-character comm matched as a prefix
export function anyRunning(running: string[], wanted: string[]): boolean {
  const have = running.map(r => r.toLowerCase())
  return wanted.some(w => {
    const n = w.toLowerCase()
    return have.some(h => h === n || (h.length === 15 && n.startsWith(h)))
  })
}

function windowsNames(): Promise<string[]> {
  return new Promise(resolve => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? [] : parseTasklistCsv(String(stdout)))
    })
  })
}

function linuxNames(): string[] {
  const out: string[] = []
  let pids: string[] = []
  try { pids = readdirSync('/proc').filter(p => /^\d+$/.test(p)) } catch { return out }
  for (const pid of pids) {
    try { out.push(readFileSync(`/proc/${pid}/comm`, 'utf-8').trim()) } catch { /* gone */ }
    try { out.push(basename(readlinkSync(`/proc/${pid}/exe`))) } catch { /* not ours to read */ }
  }
  return out
}

export async function runningProcessNames(os: 'win32' | 'linux' | 'darwin'): Promise<string[]> {
  if (os === 'win32') return windowsNames()
  if (os === 'linux') return linuxNames()
  return []
}
