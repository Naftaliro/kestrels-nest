// Where Thunderstore keeps mod icons. Checked against the live Valheim package index on
// 2026-12-03: all 115,022 version icons are https://ccdn.thunderstore.io/live/repository/icons/
// <Owner>-<Name>-<version>.png. The page's Content-Security-Policy (vite.config.mts) allows
// pictures from this folder only, not the rest of the CDN (package zips, index chunks).
export const THUNDERSTORE_ICON_HOST = 'ccdn.thunderstore.io'
export const THUNDERSTORE_ICON_PATH = '/live/repository/icons/'
export const THUNDERSTORE_ICON_SOURCE = `https://${THUNDERSTORE_ICON_HOST}${THUNDERSTORE_ICON_PATH}`

// A mod's icon, only when it's in that folder (anything else would tell another server who's looking)
export function thunderstoreIconUrl(url: unknown): string | undefined {
  if (typeof url !== 'string' || url.length > 2048) return undefined
  try {
    const u = new URL(url)
    const ok = u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname === THUNDERSTORE_ICON_HOST
      && u.pathname.startsWith(THUNDERSTORE_ICON_PATH) && !u.pathname.includes('..')
    return ok ? u.href : undefined
  } catch {
    return undefined
  }
}
