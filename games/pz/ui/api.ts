// What the Project Zomboid screens call: Knox Launcher's window.electronAPI, put back
// together from the core's API (window.hub: window controls, dialogs, playit, updates) and
// this game's own (window.hub.games.pz, on game:pz:* channels). Sections both have are
// merged one level deep (network: UPnP from the core, the firewall rule from PZ; fs: config
// files from the core, finding the server launcher from PZ). Where both have the same
// function the game's wins (settings: PZ's view includes the core's shared keys).

type Api = ElectronAPI

let merged: Api | null = null

function build(): Api {
  const hub = (window as unknown as { hub: Record<string, unknown> & { games: Record<string, Record<string, unknown>> } }).hub
  const { games, ...core } = hub
  const pz = games.pz || {}
  const out: Record<string, unknown> = { ...core }
  for (const [k, v] of Object.entries(pz)) {
    const c = out[k]
    out[k] = c && typeof c === 'object' && v && typeof v === 'object' ? { ...(c as object), ...(v as object) } : v
  }
  return out as unknown as Api
}

// built on first use: the window object is there by then, and tests can set it up first
export const pzApi: Api = new Proxy({} as Api, {
  get(_t, key: string) {
    if (!merged) merged = build()
    return (merged as unknown as Record<string, unknown>)[key]
  },
})
