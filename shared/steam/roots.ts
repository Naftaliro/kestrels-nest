// Where Steam may be installed, per OS, as candidates (the caller keeps the ones that exist).
// Pure. Shared by the core's detection and any game that needs it (moved here from the
// Valheim module so there's one list).
//
// Linux: native Steam (~/.local/share/Steam, with ~/.steam/steam and ~/.steam/root usually
// links to it; Debian's own package uses ~/.steam/debian-installation), the Flatpak
// (~/.var/app/com.valvesoftware.Steam/...), and the Snap.

export type OsPlatform = 'win32' | 'linux';

export interface HostEnv {
  HOME?: string;
  USERPROFILE?: string;
  XDG_DATA_HOME?: string;
  XDG_CONFIG_HOME?: string;
  'ProgramFiles(x86)'?: string;
  ProgramFiles?: string;
}

export type SteamFlavor = 'windows' | 'native' | 'flatpak' | 'snap';

export interface SteamRoot {
  path: string;
  flavor: SteamFlavor;
}

export const FLATPAK_STEAM_ID = 'com.valvesoftware.Steam';

/**
 * Where Steam may live, most likely first. On Windows core should put the
 * registry value (HKCU\Software\Valve\Steam\SteamPath) first via `registrySteamPath`.
 * On Linux ~/.steam/steam and ~/.steam/root are usually symlinks to
 * ~/.local/share/Steam; detection de-duplicates by library path.
 */
export function steamRootCandidates(platform: OsPlatform, env: HostEnv, registrySteamPath?: string): SteamRoot[] {
  if (platform === 'win32') {
    const out: SteamRoot[] = [];
    if (registrySteamPath) out.push({ path: registrySteamPath.replace(/\//g, '\\'), flavor: 'windows' });
    out.push({ path: `${env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'}\\Steam`, flavor: 'windows' });
    if (env.ProgramFiles) out.push({ path: `${env.ProgramFiles}\\Steam`, flavor: 'windows' });
    return dedupe(out, true);
  }
  if (!env.HOME) throw new Error('HOME is not set');
  const h = env.HOME.replace(/\/+$/, '');
  const dataHome = env.XDG_DATA_HOME || `${h}/.local/share`;
  const fp = `${h}/.var/app/${FLATPAK_STEAM_ID}`;
  return dedupe([
    { path: `${dataHome}/Steam`, flavor: 'native' },
    { path: `${h}/.steam/steam`, flavor: 'native' },
    { path: `${h}/.steam/root`, flavor: 'native' },
    { path: `${h}/.steam/debian-installation`, flavor: 'native' },
    // Flatpak sets HOME to ~/.var/app/<id> for Steam, so its data lives under there.
    { path: `${fp}/.local/share/Steam`, flavor: 'flatpak' },
    { path: `${fp}/data/Steam`, flavor: 'flatpak' },
    { path: `${h}/snap/steam/common/.local/share/Steam`, flavor: 'snap' },
  ], false);
}

function dedupe(roots: SteamRoot[], caseInsensitive: boolean): SteamRoot[] {
  const seen = new Set<string>();
  return roots.filter((r) => {
    const k = caseInsensitive ? r.path.toLowerCase() : r.path;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
