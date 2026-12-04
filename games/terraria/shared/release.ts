// Where the server programs come from, read from their official lists. Pure: the main side
// fetches the JSON and hands it in.
//
//   vanilla     terraria.org's own list (VANILLA_INDEX_URL) of dedicated server zips, newest
//               first: ["terraria-server-1462.zip", ...]. One zip holds Windows/, Linux/ and
//               Mac/ folders under a folder named after the version ("1462/"). No checksum is
//               published; https only, and only from terraria.org.
//   tModLoader  its GitHub releases (the same builds Steam ships): tModLoader.zip with a
//               sha256 digest on each asset. "stable" releases are named
//               "1.4.4-refs/heads/stable Version Update: v2026.10.3.1"; previews are prereleases.
//   .NET        tModLoader runs on the exact runtime its tModLoader.runtimeconfig.json names
//               (8.0.0 today, roll-forward off); Microsoft's releases.json lists each file
//               with its sha512.

export interface VanillaRelease {
  /** "1.4.6.2" */
  version: string
  /** "1462" (the zip's folder name too) */
  code: string
  fileName: string
  url: string
}

/** "1462" -> "1.4.6.2", "146" -> "1.4.6", "1449" -> "1.4.4.9". */
export function versionFromCode(code: string): string {
  const d = code.split('')
  if (d.length < 3) return code
  return [d[0], d[1], d[2], ...(d.length > 3 ? [d.slice(3).join('')] : [])].join('.')
}

/** Numbers to compare versions ("1.4.6.2" > "1.4.6"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

/** The newest PC dedicated server from terraria.org's list (null when the answer is odd). */
export function latestVanilla(names: unknown, base: string): VanillaRelease | null {
  if (!Array.isArray(names)) return null
  const found: VanillaRelease[] = []
  for (const n of names) {
    if (typeof n !== 'string') continue
    const m = n.match(/^terraria-server-(\d{3,6})\.zip$/)
    if (!m) continue
    found.push({ code: m[1], version: versionFromCode(m[1]), fileName: n, url: base + n })
  }
  found.sort((a, b) => compareVersions(b.version, a.version))
  return found[0] || null
}

/** The zip's folder for this OS: "1462/Windows/" or "1462/Linux/". */
export function vanillaZipFolder(code: string, os: 'win32' | 'linux'): string {
  return `${code}/${os === 'win32' ? 'Windows' : 'Linux'}/`
}

/**
 * From the Linux folder, what the portable Windows build needs (our fix for Windows PCs
 * without XNA): the FNA build of the server and FNA itself. Never the Mono runtime files
 * (mscorlib.dll, System*.dll...): .NET Framework brings its own.
 */
export const PORTABLE_FILES = ['TerrariaServer.exe', 'FNA.dll', 'FNA.dll.config', 'OpenNAT.dll', 'System.Windows.Forms.dll.config']

export interface TmlRelease {
  /** "v2026.10.3.1" */
  tag: string
  version: string
  prerelease: boolean
  /** "1.4.4" */
  terraria?: string
  url: string
  sha256?: string
  sizeBytes?: number
  publishedAt?: string
}

/** tModLoader's releases from GitHub's API (newest first; stable only unless asked). */
export function tmlReleases(json: unknown, o: { preview?: boolean } = {}): TmlRelease[] {
  if (!Array.isArray(json)) return []
  const out: TmlRelease[] = []
  for (const r of json) {
    if (!r || typeof r !== 'object') continue
    const rel = r as Record<string, unknown>
    const tag = typeof rel.tag_name === 'string' ? rel.tag_name : ''
    if (!/^v\d{4}\.\d{1,2}\.\d{1,3}\.\d{1,3}$/.test(tag)) continue
    if (rel.draft === true) continue
    const prerelease = rel.prerelease === true
    if (prerelease && !o.preview) continue
    const assets = Array.isArray(rel.assets) ? rel.assets as Array<Record<string, unknown>> : []
    const zip = assets.find(a => a && a.name === 'tModLoader.zip')
    const url = typeof zip?.browser_download_url === 'string' ? zip.browser_download_url : ''
    if (!/^https:\/\/github\.com\/tModLoader\/tModLoader\/releases\/download\//.test(url)) continue
    const digest = typeof zip?.digest === 'string' ? zip.digest.match(/^sha256:([0-9a-f]{64})$/i)?.[1]?.toLowerCase() : undefined
    const name = typeof rel.name === 'string' ? rel.name : ''
    const terraria = name.match(/^(\d+\.\d+\.\d+)-/)?.[1]
    out.push({
      tag, version: tag.slice(1), prerelease, url,
      ...(terraria ? { terraria } : {}),
      ...(digest ? { sha256: digest } : {}),
      ...(typeof zip?.size === 'number' ? { sizeBytes: zip.size } : {}),
      ...(typeof rel.published_at === 'string' ? { publishedAt: rel.published_at } : {}),
    })
  }
  return out.sort((a, b) => compareVersions(b.version, a.version))
}

/** A tModLoader version as Steam Workshop folder names use it: "2026.10.3.1" -> "2026.10". */
export function tmlMajorMinor(version: string): string {
  return version.replace(/^v/, '').split('.').slice(0, 2).join('.')
}

/** The runtime version from tModLoader.runtimeconfig.json ("8.0.0"), null when it's not there. */
export function runtimeVersion(runtimeConfigJson: string): string | null {
  try {
    const j = JSON.parse(runtimeConfigJson) as { runtimeOptions?: { framework?: { name?: string; version?: string } } }
    const f = j.runtimeOptions?.framework
    if (f?.name !== 'Microsoft.NETCore.App' || typeof f.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(f.version)) return null
    return f.version
  } catch {
    return null
  }
}

/** Microsoft's file for that runtime on this OS (x64), from releases.json. */
export function dotnetRuntimeFile(releasesJson: unknown, version: string, os: 'win32' | 'linux'): { url: string; sha512: string } | null {
  const rid = os === 'win32' ? 'win-x64' : 'linux-x64'
  const ext = os === 'win32' ? '.zip' : '.tar.gz'
  const releases = (releasesJson as { releases?: unknown })?.releases
  if (!Array.isArray(releases)) return null
  for (const r of releases) {
    const rt = (r as { runtime?: { version?: string; files?: unknown } })?.runtime
    if (rt?.version !== version || !Array.isArray(rt.files)) continue
    for (const f of rt.files as Array<Record<string, unknown>>) {
      if (f.rid !== rid || typeof f.name !== 'string' || !f.name.endsWith(ext) || typeof f.url !== 'string' || typeof f.hash !== 'string') continue
      if (!/^https:\/\//.test(f.url) || !/^[0-9a-f]{128}$/i.test(f.hash)) continue
      return { url: f.url, sha512: f.hash.toLowerCase() }
    }
  }
  return null
}

/** "8.0.0" -> "8.0" (the metadata channel). */
export const dotnetChannel = (version: string) => version.split('.').slice(0, 2).join('.')
