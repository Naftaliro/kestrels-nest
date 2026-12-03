// Links into the Steam client ("Get it on Steam") and the store page as a fallback for people
// without Steam. Built from an app id only; the main process checks the id belongs to a game in
// the registry before opening anything.

export type SteamAction = 'store' | 'install' | 'run'
export const STEAM_ACTIONS: readonly SteamAction[] = ['store', 'install', 'run']

export function validAppId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id < 2 ** 31
}

export function steamClientUrl(action: SteamAction, appId: number): string {
  if (!STEAM_ACTIONS.includes(action) || !validAppId(appId)) throw new Error('not a Steam link')
  // steam://store/<id> opens the store page in the Steam client, install/<id> asks to install,
  // rungameid/<id> starts it
  return action === 'run' ? `steam://rungameid/${appId}` : `steam://${action}/${appId}`
}

export function steamStoreWebUrl(appId: number): string {
  if (!validAppId(appId)) throw new Error('not a Steam app id')
  return `https://store.steampowered.com/app/${appId}/`
}
