// Project Zomboid's preload API: Knox Launcher's window.electronAPI sections that belong to
// the game. The core exposes it as window.hub.games.pz, and every channel here is really
// game:pz:<channel> (the ipcRenderer handed in is scoped). The PZ screens reach it, merged
// with the core's API, through games/pz/ui/api.ts.

import type { GameIpcRenderer } from '../../shared/games/types'

export function pzPreload(ipcRenderer: GameIpcRenderer) {
  return {
    // App-wide settings
    settings: {
      get: () => ipcRenderer.invoke('settings:get'),
      set: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
    },

    network: {
      checkUpnp: (port: number, publicIp: string | null) => ipcRenderer.invoke('network:checkUpnp', port, publicIp),
      firewallStatus: () => ipcRenderer.invoke('network:firewallStatus'),
      addFirewallRule: (serverInstallPath: string) => ipcRenderer.invoke('network:addFirewallRule', serverInstallPath),
      removeFirewallRule: () => ipcRenderer.invoke('network:removeFirewallRule'),
    },

    // SteamCMD
    steamcmd: {
      download: (targetDir: string) => ipcRenderer.invoke('steamcmd:download', targetDir),
      installServer: (steamcmdPath: string, installDir: string, onProgress: (line: string) => void, buildVersion?: 'b41' | 'b42', branch?: string) => {
        const channel = `steamcmd:progress:${Date.now()}`
        ipcRenderer.on(channel, (_e, line) => onProgress(line))
        return ipcRenderer.invoke('steamcmd:installServer', { steamcmdPath, installDir, channel, buildVersion, branch })
          .finally(() => ipcRenderer.removeAllListeners(channel))
      },
      updateServer: (steamcmdPath: string, installDir: string, onProgress: (line: string) => void, buildVersion?: 'b41' | 'b42', branch?: string) => {
        const channel = `steamcmd:progress:${Date.now()}`
        ipcRenderer.on(channel, (_e, line) => onProgress(line))
        return ipcRenderer.invoke('steamcmd:updateServer', { steamcmdPath, installDir, channel, buildVersion, branch })
          .finally(() => ipcRenderer.removeAllListeners(channel))
      },
      checkInstalled: (installDir: string) => ipcRenderer.invoke('steamcmd:checkInstalled', installDir),
      checkUpdate: (installDir: string) => ipcRenderer.invoke('steamcmd:checkUpdate', installDir),
      branches: (force?: boolean) => ipcRenderer.invoke('steamcmd:branches', force),
      chooseBranch: (installDir: string, branch: string) => ipcRenderer.invoke('steamcmd:chooseBranch', installDir, branch),
      findSteamInstall: () => ipcRenderer.invoke('steamcmd:findSteamInstall'),
      downloadMods: (workshopIds: string[], onEvent: (e: unknown) => void, installDir?: string) => {
        const channel = `steamcmd:mods:${Date.now()}:${Math.random()}`
        ipcRenderer.on(channel, (_e, payload) => onEvent(payload))
        return ipcRenderer.invoke('steamcmd:downloadMods', { workshopIds, channel, installDir })
          .finally(() => ipcRenderer.removeAllListeners(channel))
      },
    },

    // Server management
    server: {
      start: (profileId: string, opts?: { withoutBackup?: boolean }) => ipcRenderer.invoke('server:start', profileId, opts),
      stop: (profileId: string) => ipcRenderer.invoke('server:stop', profileId),
      restart: (profileId: string) => ipcRenderer.invoke('server:restart', profileId),
      getStatus: (profileId: string) => ipcRenderer.invoke('server:getStatus', profileId),
      getAllStatuses: () => ipcRenderer.invoke('server:getAllStatuses'),
      sendCommand: (profileId: string, command: string) => ipcRenderer.invoke('server:sendCommand', profileId, command),
      getPlayers: (profileId: string) => ipcRenderer.invoke('server:getPlayers', profileId),
      preflight: (profileId: string) => ipcRenderer.invoke('server:preflight', profileId),
      playerAction: (profileId: string, action: string, name: string) => ipcRenderer.invoke('server:playerAction', profileId, action, name),
      knownPlayers: (profileId: string) => ipcRenderer.invoke('server:knownPlayers', profileId),
      restartWithWarning: (profileId: string, minutes: number) => ipcRenderer.invoke('server:restartWithWarning', profileId, minutes),
      listBackups: (profileId: string) => ipcRenderer.invoke('server:listBackups', profileId),
      backupNow: (profileId: string) => ipcRenderer.invoke('server:backupNow', profileId),
      restoreBackup: (profileId: string, name: string) => ipcRenderer.invoke('server:restoreBackup', profileId, name),
      openBackups: (profileId: string) => ipcRenderer.invoke('server:openBackups', profileId),
      dataFolder: (profileId: string) => ipcRenderer.invoke('server:dataFolder', profileId),
      useOwnDataFolder: (profileId: string) => ipcRenderer.invoke('server:useOwnDataFolder', profileId),
      onModUpdates: (callback: (profileId: string, names: string[]) => void) => {
        const handler = (_e: unknown, profileId: string, names: string[]) => callback(profileId, names)
        ipcRenderer.on('server:modUpdates', handler)
        return () => ipcRenderer.removeListener('server:modUpdates', handler)
      },
      networkInfo: () => ipcRenderer.invoke('server:networkInfo'),
      onPlayers: (callback: (profileId: string, players: string[]) => void) => {
        const handler = (_e: unknown, profileId: string, players: string[]) => callback(profileId, players)
        ipcRenderer.on('server:players', handler)
        return () => ipcRenderer.removeListener('server:players', handler)
      },
      onProblem: (callback: (profileId: string, problem: { hint: string; line: string; at: number; fix?: string }) => void) => {
        const handler = (_e: unknown, profileId: string, problem: { hint: string; line: string; at: number; fix?: string }) => callback(profileId, problem)
        ipcRenderer.on('server:problem', handler)
        return () => ipcRenderer.removeListener('server:problem', handler)
      },
      onConsoleOutput: (profileId: string, callback: (line: string) => void) => {
        const channel = `server:console:${profileId}`
        const handler = (_e: unknown, line: string) => callback(line)
        ipcRenderer.on(channel, handler)
        return () => ipcRenderer.removeListener(channel, handler)
      },
      onStatusChange: (callback: (profileId: string, status: string) => void) => {
        const handler = (_e: unknown, profileId: string, status: string) => callback(profileId, status)
        ipcRenderer.on('server:statusChange', handler)
        return () => ipcRenderer.removeListener('server:statusChange', handler)
      },
    },

    // World backups, going back to one, and game updates with a backup first
    backups: {
      summary: (profileId: string) => ipcRenderer.invoke('backups:summary', profileId),
      check: (profileId: string, id: string) => ipcRenderer.invoke('backups:check', profileId, id),
      rollback: (profileId: string, id: string, opts: unknown) => ipcRenderer.invoke('backups:rollback', profileId, id, opts),
      undoRollback: (profileId: string, opts?: unknown) => ipcRenderer.invoke('backups:undoRollback', profileId, opts),
      delete: (profileId: string, id: string) => ipcRenderer.invoke('backups:delete', profileId, id),
      updateGame: (installDir: string, opts?: unknown) => ipcRenderer.invoke('backups:updateGame', installDir, opts),
      onChanged: (callback: (profileId: string) => void) => {
        const handler = (_e: unknown, profileId: string) => callback(profileId)
        ipcRenderer.on('backups:changed', handler)
        return () => ipcRenderer.removeListener('backups:changed', handler)
      },
      onProgress: (callback: (profileId: string, text: string) => void) => {
        const handler = (_e: unknown, profileId: string, text: string) => callback(profileId, text)
        ipcRenderer.on('backups:progress', handler)
        return () => ipcRenderer.removeListener('backups:progress', handler)
      },
      onUpdateProgress: (callback: (installDir: string, text: string) => void) => {
        const handler = (_e: unknown, installDir: string, text: string) => callback(installDir, text)
        ipcRenderer.on('backups:updateProgress', handler)
        return () => ipcRenderer.removeListener('backups:updateProgress', handler)
      },
    },

    // what's being changed right now (game updates, rollbacks...), see electron/ipc/busy.ts
    busy: {
      list: () => ipcRenderer.invoke('busy:list'),
      dismiss: (id: number) => ipcRenderer.invoke('busy:dismiss', id),
      onChanged: (callback: (state: unknown) => void) => {
        const handler = (_e: unknown, state: unknown) => callback(state)
        ipcRenderer.on('busy:changed', handler)
        return () => ipcRenderer.removeListener('busy:changed', handler)
      },
    },

    // Profile management
    profiles: {
      list: () => ipcRenderer.invoke('profiles:list'),
      get: (id: string) => ipcRenderer.invoke('profiles:get', id),
      save: (profile: unknown) => ipcRenderer.invoke('profiles:save', profile),
      delete: (id: string) => ipcRenderer.invoke('profiles:delete', id),
      duplicate: (id: string) => ipcRenderer.invoke('profiles:duplicate', id),
    },

    // Config file management
    config: {
      sources: (profileId: string) => ipcRenderer.invoke('config:sources', profileId),
      presets: (installPath?: string) => ipcRenderer.invoke('config:presets', installPath),
      writeIni: (serverName: string, dataPath: string, settings: unknown) => ipcRenderer.invoke('config:writeIni', serverName, dataPath, settings),
      writeSandbox: (serverName: string, dataPath: string, settings: unknown) => ipcRenderer.invoke('config:writeSandbox', serverName, dataPath, settings),
    },

    // Mod management
    mods: {
      getDetails: (workshopIds: string[]) => ipcRenderer.invoke('mods:getDetails', workshopIds),
      getCollection: (workshopId: string) => ipcRenderer.invoke('mods:getCollection', workshopId),
      scanInstalled: (serverInstallPath: string, workshopIds: string[]) => ipcRenderer.invoke('mods:scanInstalled', serverInstallPath, workshopIds),
      resolvePack: (ids: string[], withDeps?: boolean) => ipcRenderer.invoke('mods:resolvePack', ids, withDeps),
      installLocal: (modIds: string[], worldSavePath?: string) => ipcRenderer.invoke('localMods:install', modIds, worldSavePath),
      // the server install's Steam build id, for "checked on 42.x" on the ready-made servers
      serverBuild: (installDir: string) => ipcRenderer.invoke('presets:serverBuild', installDir),
    },

    // Fix mods on the Workshop (host side)
    workshop: {
      prepare: (profileId: string, modId: string) => ipcRenderer.invoke('workshop:prepare', profileId, modId),
      status: (profileId: string, modId: string) => ipcRenderer.invoke('workshop:status', profileId, modId),
      useWorkshopCopy: (profileId: string, modId: string, workshopId: string) => ipcRenderer.invoke('workshop:useWorkshopCopy', profileId, modId, workshopId),
      openFolder: (dir: string) => ipcRenderer.invoke('workshop:openFolder', dir),
    },

    // Play mode (the player's side) + server packs
    modBackups: {
      status: (withSize?: boolean) => ipcRenderer.invoke('modBackups:status', withSize),
      configure: (patch: { enabled?: boolean; dir?: string }) => ipcRenderer.invoke('modBackups:configure', patch),
      backupNow: (items: Array<{ workshopId: string; name?: string }>) => ipcRenderer.invoke('modBackups:backupNow', items),
      use: (workshopId: string, worldSavePath?: string) => ipcRenderer.invoke('modBackups:use', workshopId, worldSavePath),
    },

    client: {
      state: () => ipcRenderer.invoke('client:state'),
      searchDrives: () => ipcRenderer.invoke('client:searchDrives'),
      useGameDir: (dir: string) => ipcRenderer.invoke('client:useGameDir', dir),
      listServers: () => ipcRenderer.invoke('client:listServers'),
      openPack: () => ipcRenderer.invoke('client:openPack'),
      removeServer: (id: string) => ipcRenderer.invoke('client:removeServer', id),
      setAccount: (id: string, account: { username: string; password: string }) => ipcRenderer.invoke('client:setAccount', id, account),
      installFixes: (id: string) => ipcRenderer.invoke('client:installFixes', id),
      launch: (id?: string, join?: boolean) => ipcRenderer.invoke('client:launch', id, join),
      exportPack: (profileId: string, opts: { address?: string; includePassword?: boolean; includeSettings?: boolean }) => ipcRenderer.invoke('client:exportPack', profileId, opts),
      openPackForHost: () => ipcRenderer.invoke('client:openPackForHost'),
      installPackFixes: (path: string, worldSavePath?: string) => ipcRenderer.invoke('client:installPackFixes', path, worldSavePath),
    },

    // client mod profiles: what's in one, and the mods the game can load (the profile
    // switching itself is the core's window.hub.profiles)
    clientMods: {
      installed: () => ipcRenderer.invoke('clientMods:installed'),
      profile: (id: string) => ipcRenderer.invoke('clientMods:profile', id),
      setList: (id: string, mods: unknown[]) => ipcRenderer.invoke('clientMods:setList', id, mods),
    },

    // World management
    world: {
      wipe: (serverName: string, dataPath: string) => ipcRenderer.invoke('world:wipe', serverName, dataPath),
      getSize: (serverName: string, dataPath: string) => ipcRenderer.invoke('world:getSize', serverName, dataPath),
    },

    // bringing a Knox Launcher install over (games/pz/main/knoxImport.ts)
    knox: {
      scan: () => ipcRenderer.invoke('knox:scan'),
      import: () => ipcRenderer.invoke('knox:import'),
      undo: () => ipcRenderer.invoke('knox:undo'),
      dismiss: () => ipcRenderer.invoke('knox:dismiss'),
      onProgress: (callback: (step: string, state: 'running' | 'done') => void) => {
        const handler = (_e: unknown, step: string, state: 'running' | 'done') => callback(step, state)
        ipcRenderer.on('knox:progress', handler)
        return () => ipcRenderer.removeListener('knox:progress', handler)
      },
    },

    fs: {
      findServerBat: (dir: string) => ipcRenderer.invoke('fs:findServerBat', dir),
    },
  }
}

export type PzPreloadApi = ReturnType<typeof pzPreload>
