import type { HubApi } from '../../main/preload'

// window.hub, from core/main/preload.ts
declare global {
  interface Window {
    hub: HubApi
  }
}

export {}
