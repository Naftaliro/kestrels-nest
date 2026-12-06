// An error in plain words, for the window and the log. The app's own errors are already plain
// and pass through as they are; what Node and the system throw ("EBUSY: resource busy or
// locked, rename 'C:\...\world.db' -> ...") becomes a sentence that says what to do, naming the
// file (or host, or port) and keeping the code at the end for whoever helps ("(EBUSY)").

const FILE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOSPC', 'ENOENT', 'EROFS', 'ENAMETOOLONG', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EEXIST', 'EXDEV', 'EISDIR', 'ENOTDIR'])
const NET_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNABORTED', 'EPIPE'])

// the last part of a path, either slash
function nameOf(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || path
}

// the 'quoted' path in a Node message; of a rename or copy ("rename 'a' -> 'b'"), where it was
// going: the file the user knows (a is often a temporary copy)
function pathIn(message: string): string | null {
  const m = message.match(/'([^']+)'(?:\s*->\s*'([^']+)')?/)
  return m ? (m[2] || m[1]) : null
}

// what Electron puts in front of an error thrown in the main process, when the window's call
// to it fails ("Error invoking remote method 'x': Error: ...")
const IPC_PREFIX = /^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/

export function errorText(e: unknown): string {
  const err = e as (NodeJS.ErrnoException & { hostname?: string; port?: number; address?: string }) | null | undefined
  const message = (e instanceof Error ? e.message : typeof e === 'string' ? e : String(e)).replace(IPC_PREFIX, '')
  const code = typeof err?.code === 'string' ? err.code : (message.match(/^([A-Z][A-Z_]+):/)?.[1] ?? '')
  if (!code || (!FILE_CODES.has(code) && !NET_CODES.has(code) && code !== 'EADDRINUSE' && !/^spawn .+ ENOENT$/.test(message))) {
    // something thrown that says nothing
    return !message.trim() || ['undefined', 'null', '[object Object]'].includes(message) ? 'Something went wrong (no details).' : message
  }
  const path = (err as { dest?: string } | null | undefined)?.dest || err?.path || pathIn(message)
  const file = path ? nameOf(path) : null
  const tag = ` (${code})`

  if (/^spawn .+ ENOENT$/.test(message) || (code === 'ENOENT' && err?.syscall?.startsWith('spawn'))) {
    const what = nameOf(err?.path || message.replace(/^spawn (.+) ENOENT$/, '$1'))
    return `Couldn't start ${what}: it isn't there. Install it again, or check the folder in the app's settings.${tag}`
  }
  switch (code) {
    case 'EPERM':
    case 'EACCES':
      return `${file ? `Couldn't change ${file}` : "Couldn't change a file"}: it's in use, or this account isn't allowed to change it. Close the game and anything else using that folder, then try again.${tag}`
    case 'EBUSY':
      return `${file ? `${file} is in use` : 'A file is in use'}. Close the game and anything else using that folder, then try again.${tag}`
    case 'ENOSPC':
      return `The drive is full. Make some room on it, then try again.${tag}`
    case 'ENOENT':
      return `${file ? `${file} isn't there` : "A file isn't there"} (moved or deleted?). Look again, or pick the folder again.${tag}`
    case 'EROFS':
      return `That drive can't be written to (it's read-only).${tag}`
    case 'ENAMETOOLONG':
      return `A file path is too long for the system. Pick a folder with a shorter path.${tag}`
    case 'EMFILE':
    case 'ENFILE':
      return `Too many files are open right now. Try again in a moment.${tag}`
    case 'ENOTEMPTY':
    case 'EEXIST':
      return `${file ? `${file} is already there` : 'Something is already there'} and wasn't replaced. Move it away, then try again.${tag}`
    case 'EXDEV':
      return `Couldn't move ${file || 'that'} to another drive in one step. Pick a folder on the same drive.${tag}`
    case 'EISDIR':
    case 'ENOTDIR':
      return `${file ? `${file} is` : "That's"} a folder where a file should be (or the other way round).${tag}`
    case 'EADDRINUSE': {
      const port = err?.port ?? message.match(/:(\d{2,5})\b/)?.[1]
      return `${port ? `Port ${port} is` : 'That port is'} already used by another program. Stop that program, or pick another port.${tag}`
    }
  }
  // the network
  const host = err?.hostname || message.match(/(?:ENOTFOUND|EAI_AGAIN)\s+(\S+)/)?.[1] || null
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Couldn't find ${host || 'the server'} on the internet. Check the connection, then try again.${tag}`
  if (code === 'ETIMEDOUT') return `${host || 'The server'} took too long to answer. Check the connection, then try again.${tag}`
  if (code === 'ECONNREFUSED') return `Nothing answered${host ? ` at ${host}` : ''}. If it's a game server, is it running?${tag}`
  return `The connection was cut. Check the internet connection, then try again.${tag}`
}
