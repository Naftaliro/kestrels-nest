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

// The tasklist runs for a look. Listing every process costs tasklist and the app about 0.3 s of
// CPU together; asking for one program by name (IMAGENAME filter: tasklist skips every other
// process) about a tenth of that each (docs/PERFORMANCE.md). So: one filtered run per name
// asked about, and the full list only when no names are given (or one can't go in a filter)
export function tasklistRuns(wanted?: readonly string[]): string[][] {
  const all = [['/FO', 'CSV', '/NH']]
  if (!wanted) return all
  const names = wanted.filter((n, i) => wanted.findIndex(m => m.toLowerCase() === n.toLowerCase()) === i)
  if (names.some(n => !n || /["*\r\n]/.test(n))) return all
  return names.map(n => ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${n}`])
}

function tasklist(args: string[]): Promise<string[]> {
  return new Promise(resolve => {
    execFile('tasklist', args, { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? [] : parseTasklistCsv(String(stdout)))
    })
  })
}

// one after the other: a few small runs every so often, never a burst
async function windowsNames(wanted?: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const args of tasklistRuns(wanted)) out.push(...await tasklist(args))
  return out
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

// The programs running now, by name. With `wanted`, Windows only looks for those (the answer
// holds the ones running); Linux reads /proc either way. Compare with anyRunning
export async function runningProcessNames(os: 'win32' | 'linux' | 'darwin', wanted?: readonly string[]): Promise<string[]> {
  if (os === 'win32') return windowsNames(wanted)
  if (os === 'linux') return linuxNames()
  return []
}
