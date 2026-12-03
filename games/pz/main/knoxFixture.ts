// A fake Knox Launcher install for the tests (never the real one): Knox's userData with its
// real file formats (fixtures/knox/*.json, written the way Knox 1.6.2 writes them), its tools
// folder, and Zomboid data folders with worlds and backups made by the same backup store code
// Knox uses. Paths in the fixtures (%KNOX_SERVER%, %KNOX_TOOLS%) are filled in here.

import { join } from 'path'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import type { HostOS } from '../../../shared/platform'
import { createBackup, worldDir, configDir } from './backupStore'

const FIXTURES = join(__dirname, '..', 'shared', 'fixtures', 'knox')
const MAP_T_251 = Buffer.from([0x47, 0x4d, 0x54, 0x4d, 0, 0, 0, 0xfb, 1, 2, 3])

export interface FakeKnox {
  root: string
  home: string
  env: Record<string, string>
  knoxDir: string
  serverDir: string
  toolsDir: string
  zomboid: string
}

function put(path: string, data: string | Buffer) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, data)
}

const jsonText = (s: string) => JSON.stringify(s).slice(1, -1)

export function fixtureText(name: string, fill: Record<string, string>): string {
  let text = readFileSync(join(FIXTURES, name), 'utf-8')
  for (const [k, v] of Object.entries(fill)) text = text.split(`%${k}%`).join(jsonText(v))
  return text
}

export async function seedFakeKnox(root: string, os: HostOS, opts: { backups?: boolean; folderName?: string } = {}): Promise<FakeKnox> {
  const home = join(root, 'home')
  const env: Record<string, string> = os === 'windows'
    ? { USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), HOME: home }
    : { HOME: home }
  const configHome = os === 'windows' ? env.APPDATA : join(home, '.config')
  const knoxDir = join(configHome, opts.folderName || 'pz-server-manager')
  const serverDir = join(root, 'PZServer')
  const toolsDir = join(root, 'PZServerManager', 'steamcmd')
  const fill = { KNOX_SERVER: serverDir, KNOX_TOOLS: toolsDir, KNOX_SERVER_LC: serverDir.toLowerCase() }
  for (const f of ['profiles.json', 'settings.json', 'play-servers.json', 'game-builds.json']) put(join(knoxDir, f), fixtureText(f, fill))
  put(join(toolsDir, os === 'windows' ? 'steamcmd.exe' : 'steamcmd.sh'), '')

  const zomboid = join(home, 'Zomboid')
  // Cozy Friends: its own data folder (Zomboid\Knox servers\Cozy_Friends), two backups
  const cozy = { dataDir: join(zomboid, 'Knox servers', 'Cozy_Friends'), serverName: 'Cozy_Friends' }
  put(join(worldDir(cozy), 'map_t.bin'), MAP_T_251)
  put(join(worldDir(cozy), 'map', '10', '20.bin'), 'chunk 10 20')
  put(join(cozy.dataDir, 'db', 'Cozy_Friends.db'), 'accounts')
  put(join(configDir(cozy), 'Cozy_Friends.ini'), 'PVP=false\n')
  // Old Muldraugh: an old server in the shared Zomboid folder, one backup from before manifests
  const old = { dataDir: zomboid, serverName: 'Old_Muldraugh' }
  put(join(worldDir(old), 'map_t.bin'), MAP_T_251)
  put(join(configDir(old), 'Old_Muldraugh.ini'), 'PVP=true\n')
  if (opts.backups !== false) {
    const game = { buildId: '26486687', branch: 'unstable', version: '42.22.2' }
    await createBackup(cozy, { reason: 'start', game, mods: [], now: new Date(2026, 10, 27, 20, 0, 0) })
    put(join(worldDir(cozy), 'map', '10', '21.bin'), 'chunk 10 21')
    await createBackup(cozy, { reason: 'scheduled', game, mods: [], now: new Date(2026, 10, 28, 20, 30, 0) })
    put(join(zomboid, 'pzm-backups', 'Old_Muldraugh', '2025-03-01_10-00-00', 'world', 'map_t.bin'), MAP_T_251)
  }
  return { root, home, env, knoxDir, serverDir, toolsDir, zomboid }
}
