// Linux: the system libraries the DST server needs that its own bin64/lib64 folder doesn't bring.
// Seen on the real Linux depot (build 27075230, docs/DST.md section 11): lib64 has SDL2, fmod and
// Steam's libraries; libcurl-gnutls.so.4 comes from the system (it needs the CURL_GNUTLS_3 symbol
// version, so the plain libcurl.so.4 of an OpenSSL build can't stand in for it). Ubuntu and
// Debian usually have it; Arch, CachyOS and other Arch-based systems don't by default. Without it
// the server exits at once ("error while loading shared libraries"), so the app checks first,
// with ldd on the server program, and says what to install. Pure: ldd's output comes in.

import type { PreStartProblem } from '../../../shared/games/types'
import { distroFamily, type DistroInfo } from '../../../shared/platform'

export const CURL_GNUTLS = 'libcurl-gnutls.so.4'

/** The libraries ldd says it can't find ("libfoo.so.1 => not found"). */
export function lddMissing(output: string): string[] {
  const out: string[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/^\s*(\S+)\s+=>\s+not found\s*$/)
    if (m && !out.includes(m[1])) out.push(m[1])
  }
  return out
}

export interface CurlAdvice {
  // what to tell the user, in plain words
  message: string
  // the command to copy, when there's one for their distro
  command?: string
}

const WHAT = "The Don't Starve Together server needs libcurl-gnutls (a download library), and this computer doesn't have it yet."

export function curlGnutlsAdvice(d: DistroInfo): CurlAdvice {
  switch (distroFamily(d)) {
    case 'debian':
      // on Ubuntu 24.04 and later apt picks libcurl3t64-gnutls for this name (checked on 26.04)
      return { message: `${WHAT} Run the command below in a terminal, then start the server again.`, command: 'sudo apt install libcurl3-gnutls' }
    case 'arch':
      return { message: `${WHAT} Run the command below in a terminal, then start the server again.`, command: 'sudo pacman -S libcurl-gnutls' }
    case 'fedora':
      // Fedora's own libcurl is built with OpenSSL (other symbol versions), so it can't stand in;
      // there's no official package, only community builds (COPR), which we haven't checked
      return { message: `${WHAT} Fedora doesn't ship it (Fedora's libcurl is a different build the server can't use). There are community builds: search COPR for "libcurl-gnutls" and install one you trust, then start the server again. Or run this server on Windows or Ubuntu.` }
    default:
      return { message: `${WHAT} Install your distro's libcurl built with GnuTLS (the file is ${CURL_GNUTLS}; the package is usually called libcurl-gnutls or libcurl3-gnutls), then start the server again.` }
  }
}

export const LIBS_PROBLEM_ID = 'missing-libraries'

/** The pre-start problem for what ldd couldn't find, or null when nothing is missing. */
export function libsProblem(missing: string[], d: DistroInfo): PreStartProblem | null {
  if (!missing.length) return null
  if (missing.includes(CURL_GNUTLS)) {
    const a = curlGnutlsAdvice(d)
    const others = missing.filter(m => m !== CURL_GNUTLS)
    return {
      id: LIBS_PROBLEM_ID, level: 'error', title: 'A library the server needs is missing', message: a.message,
      ...(a.command ? { command: a.command } : {}),
      ...(others.length ? { details: others.map(o => `Also missing: ${o}`) } : {}),
    }
  }
  return {
    id: LIBS_PROBLEM_ID, level: 'error', title: 'Libraries the server needs are missing',
    message: `The server can't start: this computer is missing ${missing.length === 1 ? 'a library' : 'some libraries'} it needs (${missing.join(', ')}). Install ${missing.length === 1 ? 'it' : 'them'} with your distro's package manager, then start the server again.`,
  }
}
