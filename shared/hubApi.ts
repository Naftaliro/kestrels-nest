// What the window can ask the main process for: window.hub. The core's own API (window,
// app settings, dialogs, playit, updates, the generic game services) plus one API per game
// (window.hub.games.<id>) whose channels are all on game:<id>:*.
//
// Made here, with no Electron in it, so the desktop app's preload (core/main/preload.ts, over
// ipcRenderer) and the browser shim of headless mode (core/ui/remote/install.ts, over HTTP)
// build the very same object: one API shape, no fork of the window's code.

import type { HostOS } from './platform'
import { gameChannel } from './games/ipc'
import type { GameIpcRenderer } from './games/types'
import type { InspectResult, OpenResult, PairInput, PairResult, RemoteHostView, RemoteStatus } from './remote/client'
import { GAME_PRELOADS } from '../games/preload'

// the part of Electron's ipcRenderer the API uses (the shim implements the same)
export interface HubIpcRenderer {
  invoke(channel: string, ...args: any[]): Promise<any>
  send(channel: string, ...args: any[]): void
  on(channel: string, listener: (event: any, ...args: any[]) => void): unknown
  removeListener(channel: string, listener: (...args: any[]) => void): unknown
  removeAllListeners(channel: string): unknown
}

// a browser on a headless Kestrel's Nest: which device this is, the host it talks to, and
// what it may do there (view: only look, core/ui/remote/viewOnly.ts)
export interface RemoteInfo {
  device: string
  host: string
  role: 'full' | 'view'
}

export function makeHub(ipcRenderer: HubIpcRenderer, os: HostOS, remote: RemoteInfo | null = null) {
  function scoped(gameId: string): GameIpcRenderer {
    // the same listener has to come off again, so the wrapped ones are remembered
    const wrapped = new WeakMap<(...a: any[]) => void, (...a: any[]) => void>()
    return {
      invoke: (channel, ...args) => ipcRenderer.invoke(gameChannel(gameId, channel), ...args),
      send: (channel, ...args) => ipcRenderer.send(gameChannel(gameId, channel), ...args),
      on: (channel, listener) => {
        const w = (e: unknown, ...a: any[]) => listener(e, ...a)
        wrapped.set(listener, w)
        ipcRenderer.on(gameChannel(gameId, channel), w)
      },
      removeListener: (channel, listener) => {
        const w = wrapped.get(listener)
        if (w) ipcRenderer.removeListener(gameChannel(gameId, channel), w)
      },
      removeAllListeners: (channel) => { ipcRenderer.removeAllListeners(gameChannel(gameId, channel)) },
    }
  }

  const games = Object.fromEntries(Object.entries(GAME_PRELOADS).map(([id, make]) => [id, make(scoped(id))]))

  const hub = {
    // which OS this is ('windows' or 'linux'), for the words and paths the window shows
    // remote: set when this window is a browser on a headless Kestrel's Nest (docs/HEADLESS.md),
    // null in the desktop app
    platform: { os, remote },

    window: {
      minimize: () => ipcRenderer.send('window:minimize'),
      maximize: () => ipcRenderer.send('window:maximize'),
      close: () => ipcRenderer.send('window:close'),
    },

    shell: {
      openExternal: (url: string) => ipcRenderer.send('shell:openExternal', url),
      openPath: (path: string) => ipcRenderer.invoke('shell:openPath', path),
      openAppData: () => ipcRenderer.invoke('shell:openAppData'),
    },

    system: {
      info: () => ipcRenderer.invoke('system:info'),
      startWithWindows: (on?: boolean) => ipcRenderer.invoke('app:startWithWindows', on),
      startupProblem: () => ipcRenderer.invoke('app:startupProblem'),
    },

    // the app's own settings (SteamCMD folder, playit, the Steam Web API key...)
    appSettings: {
      get: () => ipcRenderer.invoke('hub:settings:get'),
      set: (patch: unknown) => ipcRenderer.invoke('hub:settings:set', patch),
    },

    discord: {
      test: (url: string, serverName: string) => ipcRenderer.invoke('discord:test', url, serverName),
    },

    // server alerts: the bell's history, the alert settings, Discord webhooks (links go in,
    // only masked ones come back), and the events the window listens to
    notify: {
      get: () => ipcRenderer.invoke('hub:notify:get'),
      set: (patch: unknown) => ipcRenderer.invoke('hub:notify:set', patch),
      history: () => ipcRenderer.invoke('hub:notify:history'),
      markRead: (ids?: number[]) => ipcRenderer.invoke('hub:notify:read', ids),
      clear: () => ipcRenderer.invoke('hub:notify:clear'),
      example: () => ipcRenderer.invoke('hub:notify:example'),
      addWebhook: (input: { url: string; gameId: string; profileId?: string; label?: string }) => ipcRenderer.invoke('hub:notify:webhook:add', input),
      updateWebhook: (id: string, patch: unknown) => ipcRenderer.invoke('hub:notify:webhook:update', id, patch),
      replaceWebhook: (id: string, url: string) => ipcRenderer.invoke('hub:notify:webhook:replace', id, url),
      removeWebhook: (id: string) => ipcRenderer.invoke('hub:notify:webhook:remove', id),
      testWebhook: (ref: { id: string } | { url: string; label?: string }) => ipcRenderer.invoke('hub:notify:webhook:test', ref),
      on: (channel: 'new' | 'open' | 'settings', callback: (data: any) => void) => {
        const handler = (_e: unknown, data: unknown) => callback(data)
        ipcRenderer.on(`hub:notify:${channel}`, handler)
        return () => { ipcRenderer.removeListener(`hub:notify:${channel}`, handler) }
      },
    },

    diagnostics: {
      copy: () => ipcRenderer.invoke('diagnostics:copy'),
      reportError: (where: string, message: string) => ipcRenderer.send('diagnostics:reportError', where, message),
      // how long the window took to show the library (wall-clock times, shared/startupTiming.ts)
      startup: (t: { firstPaint?: number; shell?: number; library?: number }) => ipcRenderer.send('diagnostics:startup', t),
    },

    // "Report a problem": the report's text, already scrubbed (shared/report/scrub.ts), then
    // copy it or save it on this PC. Nothing is sent anywhere. A browser on a headless host
    // only builds it (with full access): it copies and downloads with the browser itself
    report: {
      build: (opts: { gameId?: string | null; serverId?: string | null; what: string; includeDiagnostics: boolean }): Promise<{ success: true; text: string; title: string; fileName: string } | { success: false; message: string }> =>
        ipcRenderer.invoke('hub:report:build', opts),
      copy: (text: string): Promise<{ success: boolean; message?: string }> => ipcRenderer.invoke('hub:report:copy', text),
      save: (text: string, fileName?: string): Promise<{ success: true; saved: boolean; name?: string } | { success: false; message: string }> => ipcRenderer.invoke('hub:report:save', text, fileName),
    },

    // "Works with playit.gg"
    playit: {
      state: () => ipcRenderer.invoke('playit:state'),
      install: () => ipcRenderer.invoke('playit:install'),
      setup: () => ipcRenderer.invoke('playit:setup'),
      start: () => ipcRenderer.invoke('playit:start'),
      openDashboard: () => ipcRenderer.invoke('playit:openDashboard'),
    },

    network: {
      checkUpnp: (port: number, publicIp: string | null) => ipcRenderer.invoke('network:checkUpnp', port, publicIp),
    },

    dialog: {
      openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
      openFile: (options?: { filters?: Array<{ name: string; extensions: string[] }> }) => ipcRenderer.invoke('dialog:openFile', options?.filters),
      saveFile: (options: { defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }) => ipcRenderer.invoke('dialog:saveFile', options?.defaultPath, options?.filters),
    },

    updater: {
      check: () => ipcRenderer.invoke('updater:check'),
      install: (downloadUrl: string, assetName: string) => ipcRenderer.invoke('updater:install', downloadUrl, assetName),
      openReleasePage: (url: string) => ipcRenderer.invoke('updater:openReleasePage', url),
      getVersion: () => ipcRenderer.invoke('updater:getVersion'),
      onProgress: (callback: (data: { stage: string; pct: number }) => void) => {
        const handler = (_e: unknown, data: { stage: string; pct: number }) => callback(data)
        ipcRenderer.on('updater:progress', handler)
        return () => ipcRenderer.removeListener('updater:progress', handler)
      },
    },

    // config files inside a game's folders, and files picked in a dialog
    fs: {
      readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', filePath),
      writeFile: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeFile', filePath, content),
    },

    // ── Generic game services (the window names the game by id) ──
    library: {
      detect: (gameId?: string) => ipcRenderer.invoke('hub:games:detect', gameId),
      cached: () => ipcRenderer.invoke('hub:games:cached'),
    },

    configs: {
      scopes: (gameId: string) => ipcRenderer.invoke('hub:configs:scopes', gameId),
      read: (gameId: string, fileId: string, scopeId: string | null) => ipcRenderer.invoke('hub:configs:read', gameId, fileId, scopeId),
      writeValues: (gameId: string, fileId: string, scopeId: string | null, values: unknown) => ipcRenderer.invoke('hub:configs:writeValues', gameId, fileId, scopeId, values),
      writeRaw: (gameId: string, fileId: string, scopeId: string | null, text: string) => ipcRenderer.invoke('hub:configs:writeRaw', gameId, fileId, scopeId, text),
      undo: (gameId: string, fileId: string, scopeId: string | null) => ipcRenderer.invoke('hub:configs:undo', gameId, fileId, scopeId),
      history: (gameId: string, fileId: string, scopeId: string | null) => ipcRenderer.invoke('hub:configs:history', gameId, fileId, scopeId),
      files: (gameId: string, scopeId: string | null) => ipcRenderer.invoke('hub:configs:files', gameId, scopeId),
    },

    share: {
      export: (gameId: string, opts: { profileId?: string; address?: string; includePassword?: boolean }) => ipcRenderer.invoke('hub:share:export', gameId, opts),
      preview: (code: string) => ipcRenderer.invoke('hub:share:preview', code),
      import: (code: string) => ipcRenderer.invoke('hub:share:import', code),
    },

    // our compatibility fixes: which are on, and turning one on or off
    fixes: {
      state: (gameId: string) => ipcRenderer.invoke('hub:fixes:state', gameId),
      set: (gameId: string, fixId: string, on: boolean) => ipcRenderer.invoke('hub:fixes:set', gameId, fixId, on),
    },

    // Steam's own pictures of a game (header, capsule), when it's installed
    art: (gameId: string) => ipcRenderer.invoke('hub:games:art', gameId),

    // "Get it on Steam": opens the Steam client on a registry game's page (web: the store website)
    steam: {
      open: (action: 'store' | 'install' | 'run', appId: number, web = false): Promise<boolean> => ipcRenderer.invoke('hub:steam:open', action, appId, web),
    },

    // Steam Deck and Steam's Game Mode (core/main/platform/gameMode.ts): whether the app runs
    // there (controller hints from the start, full screen), and Steam's on-screen keyboard
    deck: {
      info: (): Promise<{ deck: boolean; gameMode: boolean; why: string[] }> => ipcRenderer.invoke('hub:deck:info'),
      keyboard: (): Promise<boolean> => ipcRenderer.invoke('hub:deck:keyboard'),
    },

    // join links (<protocol>://join/<code>): told when one arrives, then take it (once)
    links: {
      take: (): Promise<string | null> => ipcRenderer.invoke('hub:link:take'),
      onJoin: (callback: () => void) => {
        const handler = () => callback()
        ipcRenderer.on('hub:link:join', handler)
        return () => { ipcRenderer.removeListener('hub:link:join', handler) }
      },
    },

    servers: {
      list: (gameId: string) => ipcRenderer.invoke('hub:servers:list', gameId),
      start: (gameId: string, profileId: string) => ipcRenderer.invoke('hub:servers:start', gameId, profileId),
      stop: (gameId: string, profileId: string) => ipcRenderer.invoke('hub:servers:stop', gameId, profileId),
      // checks before a start (each may have a one-click fix), the fixes and their undo
      checks: (gameId: string, profileId: string) => ipcRenderer.invoke('hub:servers:checks', gameId, profileId),
      fix: (gameId: string, profileId: string, problemId: string) => ipcRenderer.invoke('hub:servers:fix', gameId, profileId, problemId),
      undoFix: (gameId: string, profileId: string, undoId: string) => ipcRenderer.invoke('hub:servers:undoFix', gameId, profileId, undoId),
    },

    // secrets the app keeps for a game (admin passwords): copied to the clipboard by the main
    // side, never sent to the window
    secrets: {
      copy: (gameId: string, key: string) => ipcRenderer.invoke('hub:secrets:copy', gameId, key),
      status: (gameId: string) => ipcRenderer.invoke('hub:secrets:status', gameId),
    },

    saves: {
      list: (gameId: string) => ipcRenderer.invoke('hub:saves:list', gameId),
      snapshots: (gameId: string, saveId: string) => ipcRenderer.invoke('hub:saves:snapshots', gameId, saveId),
    },

    // the game's Windows Firewall rule (one admin prompt); on Linux only the ports to open
    firewall: {
      status: (gameId: string) => ipcRenderer.invoke('hub:firewall:status', gameId),
      allow: (gameId: string) => ipcRenderer.invoke('hub:firewall:allow', gameId),
      remove: (gameId: string) => ipcRenderer.invoke('hub:firewall:remove', gameId),
    },
    // the game's server ports on the router while its servers run (Settings > Network turns it on)
    routerPorts: {
      state: (gameId: string) => ipcRenderer.invoke('hub:routerPorts:state', gameId),
    },
    // the address friends join a server at (a tunnel's, a domain...), remembered per server
    joinAddress: {
      get: (gameId: string, serverId: string) => ipcRenderer.invoke('hub:joinAddress:get', gameId, serverId),
      set: (gameId: string, serverId: string, address: string) => ipcRenderer.invoke('hub:joinAddress:set', gameId, serverId, address),
    },

    // mod profiles for every game with them (Vanilla + named sets), update warnings with the
    // last working setup, and "find the broken mod" (core/main/mods/hub.ts)
    profiles: {
      games: (): Promise<string[]> => ipcRenderer.invoke('hub:profiles:games'),
      list: (gameId: string) => ipcRenderer.invoke('hub:profiles:list', gameId),
      create: (gameId: string, name: string) => ipcRenderer.invoke('hub:profiles:create', gameId, name),
      rename: (gameId: string, id: string, name: string) => ipcRenderer.invoke('hub:profiles:rename', gameId, id, name),
      duplicate: (gameId: string, id: string, name?: string) => ipcRenderer.invoke('hub:profiles:duplicate', gameId, id, name),
      remove: (gameId: string, id: string) => ipcRenderer.invoke('hub:profiles:delete', gameId, id),
      switchTo: (gameId: string, id: string) => ipcRenderer.invoke('hub:profiles:switch', gameId, id),
      turnOff: (gameId: string) => ipcRenderer.invoke('hub:profiles:turnOff', gameId),
      turnOn: (gameId: string) => ipcRenderer.invoke('hub:profiles:turnOn', gameId),
      exportCode: (gameId: string, id: string) => ipcRenderer.invoke('hub:profiles:export', gameId, id),
      previewCode: (gameId: string, code: string) => ipcRenderer.invoke('hub:profiles:preview', gameId, code),
      importCode: (gameId: string, code: string) => ipcRenderer.invoke('hub:profiles:import', gameId, code),
      onChanged: (callback: (gameId: string) => void) => {
        const handler = (_e: unknown, gameId: string) => callback(gameId)
        ipcRenderer.on('hub:mods:changed', handler)
        return () => { ipcRenderer.removeListener('hub:mods:changed', handler) }
      },
    },

    updates: {
      status: (gameId: string) => ipcRenderer.invoke('hub:updates:status', gameId),
      check: (gameId?: string) => ipcRenderer.invoke('hub:updates:check', gameId),
      playAnyway: (gameId: string, targetKey: string, launch = false) => ipcRenderer.invoke('hub:updates:ack', gameId, targetKey, { launch }),
      rollback: (gameId: string, targetKey: string) => ipcRenderer.invoke('hub:updates:rollback', gameId, targetKey),
      undoRollback: (gameId: string, profileId: string) => ipcRenderer.invoke('hub:updates:undoRollback', gameId, profileId),
    },

    diagnose: {
      view: (gameId: string) => ipcRenderer.invoke('hub:diagnose:view', gameId),
      suspects: (gameId: string, profileId?: string) => ipcRenderer.invoke('hub:diagnose:suspects', gameId, profileId),
      start: (gameId: string, profileId?: string, mode?: 'thorough' | 'quick') => ipcRenderer.invoke('hub:diagnose:start', gameId, profileId, mode),
      answer: (gameId: string, broken: boolean) => ipcRenderer.invoke('hub:diagnose:answer', gameId, broken),
      back: (gameId: string) => ipcRenderer.invoke('hub:diagnose:back', gameId),
      launch: (gameId: string) => ipcRenderer.invoke('hub:diagnose:launch', gameId),
      restore: (gameId: string, disableCulprit?: boolean) => ipcRenderer.invoke('hub:diagnose:restore', gameId, disableCulprit),
    },

    // headless hosts this desktop app is paired with (docs/HEADLESS.md section 6). Keys stay in
    // the main process; each host opens in a pinned window of its own. Desktop only: a browser
    // on a headless host is refused all of these
    remoteHosts: {
      list: (): Promise<RemoteHostView[]> => ipcRenderer.invoke('remote:hosts:list'),
      check: (): Promise<RemoteHostView[]> => ipcRenderer.invoke('remote:hosts:check'),
      inspect: (address: string): Promise<(InspectResult & { deviceName: string }) | { ok: false; error: string }> => ipcRenderer.invoke('remote:hosts:inspect', address),
      pair: (input: PairInput): Promise<PairResult> => ipcRenderer.invoke('remote:hosts:pair', input),
      rename: (id: string, name: string): Promise<RemoteHostView[]> => ipcRenderer.invoke('remote:hosts:rename', id, name),
      remove: (id: string): Promise<{ ok: true; toldHost: boolean }> => ipcRenderer.invoke('remote:hosts:remove', id),
      open: (id: string): Promise<OpenResult> => ipcRenderer.invoke('remote:hosts:open', id),
      onChanged: (callback: (hosts: RemoteHostView[]) => void) => {
        const handler = (_e: unknown, hosts: RemoteHostView[]) => callback(hosts)
        ipcRenderer.on('remote:hosts:changed', handler)
        return () => { ipcRenderer.removeListener('remote:hosts:changed', handler) }
      },
      // a host's window had to close (removed on the host, certificate changed, gone)
      onProblem: (callback: (p: { id: string; name: string; status: RemoteStatus; message: string }) => void) => {
        const handler = (_e: unknown, p: { id: string; name: string; status: RemoteStatus; message: string }) => callback(p)
        ipcRenderer.on('remote:hosts:problem', handler)
        return () => { ipcRenderer.removeListener('remote:hosts:problem', handler) }
      },
    },

    games,
  }

  return hub
}

export type HubApi = ReturnType<typeof makeHub>
