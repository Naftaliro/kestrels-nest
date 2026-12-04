// The command line of each shard. The 64-bit server is started from its bin64 folder with:
//   -persistent_storage_root <app folder>  -conf_dir DoNotStarveTogether  -cluster <id>
//   -shard Master|Caves  -monitor_parent_process <the app's PID>  [-bind_ip 127.0.0.1]
// Console commands go in on stdin (cluster.ini [MISC] console_enabled = true; the old -console
// switch only prints a "deprecated" warning now). -monitor_parent_process makes a shard close
// itself if the app dies, so no shard is ever left running without the app. Stopping:
// c_shutdown(true) on each shard (each saves its own world, then exits).

import type { LaunchSpec } from '../../../shared/games/types'
import { CONF_DIR, SERVER_BIN_DIR, SERVER_EXE, SHARDS, type ServerPlatform, type ShardId } from './constants'
import type { StoredServer } from './storedServer'

export const STOP_COMMAND = 'c_shutdown(true)'
export const SAVE_COMMAND = 'c_save()'

export function joinPath(os: ServerPlatform, ...parts: string[]): string {
  const sep = os === 'win32' ? '\\' : '/'
  return parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).filter(Boolean).join(sep)
}

export function clusterDir(os: ServerPlatform, s: Pick<StoredServer, 'dataRoot' | 'id'>): string {
  return joinPath(os, s.dataRoot, CONF_DIR, s.id)
}

export function shardDir(os: ServerPlatform, s: Pick<StoredServer, 'dataRoot' | 'id'>, shard: ShardId): string {
  return joinPath(os, clusterDir(os, s), SHARDS[shard])
}

export function serverExe(os: ServerPlatform, installDir: string): string {
  return joinPath(os, installDir, SERVER_BIN_DIR, SERVER_EXE[os])
}

export function shardsOf(s: Pick<StoredServer, 'caves'>): ShardId[] {
  return s.caves ? ['master', 'caves'] : ['master']
}

export function shardLaunch(os: ServerPlatform, s: StoredServer, shard: ShardId, parentPid: number): LaunchSpec {
  if (!s.dataRoot || !s.installDir) throw new Error('This server has no folder yet.')
  const args = [
    '-persistent_storage_root', s.dataRoot,
    '-conf_dir', CONF_DIR,
    '-cluster', s.id,
    '-shard', SHARDS[shard],
    ...(Number.isInteger(parentPid) && parentPid > 0 ? ['-monitor_parent_process', String(parentPid)] : []),
    ...(s.localOnly ? ['-bind_ip', '127.0.0.1'] : []),
  ]
  return {
    exe: serverExe(os, s.installDir),
    args,
    cwd: joinPath(os, s.installDir, SERVER_BIN_DIR),
    // Linux: the server finds its own libraries next to it
    ...(os === 'linux' ? { env: { LD_LIBRARY_PATH: joinPath(os, s.installDir, SERVER_BIN_DIR, 'lib64') } } : {}),
    stop: { method: 'stdin', command: STOP_COMMAND },
    needsOwnConsole: false,
    detachable: false,
  }
}
