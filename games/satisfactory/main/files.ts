// Writing a file whole: next to it first, then renamed into place.

import { mkdirSync, renameSync, writeFileSync } from 'fs'
import { dirname } from 'path'

export function writeFileAtomic(path: string, data: string | Uint8Array) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}
