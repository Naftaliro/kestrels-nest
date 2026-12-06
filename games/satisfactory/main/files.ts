// Writing a file whole: next to it first, then renamed into place.

import { writeFileAtomic as writeFileAtomicCore } from '../../../core/main/fsAtomic'

export function writeFileAtomic(path: string, data: string | Uint8Array) {
  writeFileAtomicCore(path, data)
}
