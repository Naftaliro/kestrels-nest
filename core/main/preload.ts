// What the window can ask the main process for: window.hub (built in shared/hubApi.ts, which
// the browser shim of headless mode uses too). The core's own API plus one API per game
// (window.hub.games.<id>) whose channels are all on game:<id>:*.

import { contextBridge, ipcRenderer } from 'electron'
import { hostOS } from '../../shared/platform'
import { makeHub } from '../../shared/hubApi'

const hub = makeHub(ipcRenderer, hostOS(process.platform))

export type { HubApi } from '../../shared/hubApi'

contextBridge.exposeInMainWorld('hub', hub)
