// Writing a file so it's never half written: next to it first, then swapped in. If the swap
// can't happen (the file is in use, say), the copy next to it goes too: nothing like
// "ServerSettings.ini.1234.tmp" is left in a game's folder.

import { mkdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'

// mode: the file's permissions from the moment it exists (Linux; a token file is 0600, so it is
// never readable by others, not even for the moment before a chmod)
export function writeFileAtomic(path: string, data: string | Uint8Array, opts: { mode?: number } = {}): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  try {
    rmSync(tmp, { force: true })
    writeFileSync(tmp, data, opts.mode === undefined ? undefined : { mode: opts.mode })
    renameSync(tmp, path)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

export function writeJsonAtomic(path: string, value: unknown): void {
  writeFileAtomic(path, JSON.stringify(value, null, 2))
}
