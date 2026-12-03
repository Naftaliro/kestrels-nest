// IPC channel names. Core channels are hub:*, a game's own are game:<id>:*, so two games can
// both have a "server:start" without meeting. No Electron in here: main, preload and tests
// use the same names.

export function gameChannel(gameId: string, channel: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(gameId)) throw new Error(`bad game id ${gameId}`)
  return `game:${gameId}:${channel}`
}

// The game a namespaced channel belongs to, null for core ones
export function channelGame(channel: string): string | null {
  const m = channel.match(/^game:([a-z0-9][a-z0-9-]{0,31}):/)
  return m ? m[1] : null
}
