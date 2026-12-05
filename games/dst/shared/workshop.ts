// Steam Workshop items for Don't Starve Together: links and ids people paste, and Steam's
// keyless Web API answers (ISteamRemoteStorage/GetPublishedFileDetails and
// GetCollectionDetails, POST form bodies, no key). DST's Workshop tags say who needs a mod:
// all_clients_require_mod, client_only_mod, server_only_mod (checked 2026-12-04 on real
// items: 362175979 "Wormhole Marks", 356930882 "Infinite Tent Uses").

import { steamImageUrl } from '../../../shared/steam/workshopItem'
import { DST_CLIENT_APP_ID } from './constants'
import { WORKSHOP_ID } from './modFiles'
import type { ModSideDst } from './modinfo'

export const DETAILS_URL = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/'
export const COLLECTION_URL = 'https://api.steampowered.com/ISteamRemoteStorage/GetCollectionDetails/v1/'

// "https://steamcommunity.com/sharedfiles/filedetails/?id=123", ".../workshop/filedetails/?id=",
// "steam://url/CommunityFilePage/123", or just the number. Several at once (one per line or
// separated by spaces/commas) for pasting a list
export function parseWorkshopRefs(text: string): { ids: string[]; bad: string[] } {
  const ids: string[] = []
  const bad: string[] = []
  for (const part of text.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean).slice(0, 200)) {
    let id: string | null = null
    if (/^\d+$/.test(part)) id = part
    else {
      const m = /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/(?:sharedfiles|workshop)\/filedetails\/?\?(?:[^#]*&)?id=(\d+)/i.exec(part) || /^steam:\/\/url\/CommunityFilePage\/(\d+)$/i.exec(part)
      if (m) id = m[1]
    }
    if (id && WORKSHOP_ID.test(id)) { if (!ids.includes(id)) ids.push(id) } else bad.push(part.slice(0, 80))
  }
  return { ids, bad }
}

export function detailsBody(ids: string[]): string {
  return [`itemcount=${ids.length}`, ...ids.map((id, n) => `publishedfileids[${n}]=${id}`)].join('&')
}

export function collectionBody(ids: string[]): string {
  return [`collectioncount=${ids.length}`, ...ids.map((id, n) => `publishedfileids[${n}]=${id}`)].join('&')
}

export interface WorkshopItem {
  id: string
  title: string
  // a mod for this game (consumer app 322330)
  forDst: boolean
  // filetype 2
  collection: boolean
  side?: ModSideDst
  sizeBytes?: number
  updatedAt?: number
  previewUrl?: string
  tags: string[]
  // not found, hidden or removed
  missing?: boolean
}

export function sideFromTags(tags: string[]): ModSideDst | undefined {
  if (tags.includes('client_only_mod')) return 'client'
  if (tags.includes('all_clients_require_mod')) return 'all'
  if (tags.includes('server_only_mod')) return 'server'
  return undefined
}

export function parseDetails(json: unknown): WorkshopItem[] {
  const list = (json as { response?: { publishedfiledetails?: unknown[] } })?.response?.publishedfiledetails
  if (!Array.isArray(list)) return []
  const out: WorkshopItem[] = []
  for (const raw of list) {
    const x = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const id = String(x.publishedfileid ?? '')
    if (!WORKSHOP_ID.test(id)) continue
    if (x.result !== 1) { out.push({ id, title: `Workshop item ${id}`, forDst: false, collection: false, tags: [], missing: true }); continue }
    const tags = Array.isArray(x.tags) ? (x.tags as Array<{ tag?: unknown }>).map(t => String(t?.tag ?? '')).filter(Boolean).slice(0, 40) : []
    const side = sideFromTags(tags)
    const preview = steamImageUrl(x.preview_url)
    out.push({
      id,
      title: String(x.title || `Workshop item ${id}`).replace(/[\r\n]+/g, ' ').slice(0, 200),
      forDst: Number(x.consumer_app_id) === DST_CLIENT_APP_ID,
      // a collection is "made" by the Workshop itself (app 766) and its file is the list
      collection: /^steamworkshop\/collection\//.test(String(x.filename ?? '')) || Number(x.creator_app_id) === 766,
      ...(side ? { side } : {}),
      ...(Number(x.file_size) > 0 ? { sizeBytes: Number(x.file_size) } : {}),
      ...(Number(x.time_updated) > 0 ? { updatedAt: Number(x.time_updated) } : {}),
      ...(preview ? { previewUrl: preview } : {}),
      tags,
    })
  }
  return out
}

export function parseCollection(json: unknown, id: string): string[] | null {
  const list = (json as { response?: { collectiondetails?: unknown[] } })?.response?.collectiondetails
  if (!Array.isArray(list)) return null
  const entry = list.find(e => String((e as Record<string, unknown>)?.publishedfileid) === id) as Record<string, unknown> | undefined
  if (!entry || entry.result !== 1 || !Array.isArray(entry.children)) return null
  return (entry.children as Array<Record<string, unknown>>)
    .filter(c => Number(c.filetype ?? 0) !== 2)
    .map(c => String(c.publishedfileid ?? ''))
    .filter(x => WORKSHOP_ID.test(x))
    .slice(0, 300)
}

// Which of SteamCMD's lines during a Workshop download are worth showing on the Server tab: the
// item lines and real errors. Not SteamCMD's locale warning on Linux ("WARNING: setlocale(...)
// failed, using locale: 'C'"), which says "failed" but changes nothing for the download
export function steamcmdNote(line: string): string | null {
  if (/setlocale/i.test(line)) return null
  return /Downloading item|Success\. Downloaded item|ERROR|Failed/i.test(line) ? line : null
}
