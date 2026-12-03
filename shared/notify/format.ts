// What an alert says: a title and a line for the app (the bell, pop-ups, desktop
// notifications), and a Discord embed in Catppuccin Mocha colours. Players coming and going
// in a burst become one message. Pure: no Node, Electron or DOM.

import { kindInfo, type AlertEvent, type AlertTone } from './events'

// Catppuccin Mocha, as Discord embed colours
export const MOCHA_EMBED = {
  green: 0xa6e3a1,
  red: 0xf38ba8,
  peach: 0xfab387,
  yellow: 0xf9e2af,
  blue: 0x89b4fa,
  teal: 0x94e2d5,
  mauve: 0xcba6f7,
  overlay: 0x6c7086,
} as const

export interface AlertText {
  title: string
  body: string
  tone: AlertTone
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const onlineText = (n?: number) => n === undefined ? '' : ` (${plural(n, 'player')} online)`
const serverOf = (e: AlertEvent, gameName: string) => e.serverName || `${gameName} server`

// For the app: short title, one line. gameName: the game's display name
export function alertText(e: AlertEvent, gameName: string): AlertText {
  const tone = kindInfo(e.kind).tone
  const name = serverOf(e, gameName)
  switch (e.kind) {
    case 'server-started': return { tone, title: `${name} is starting`, body: "It'll say when friends can join." }
    case 'server-ready': return {
      tone,
      title: `${name} is ${e.back ? 'back ' : ''}up`,
      body: [e.joinCode ? `Join code: ${e.joinCode}.` : '', e.address ? `Friends join at ${e.address}.` : '', !e.joinCode && !e.address ? 'Friends can join now.' : ''].filter(Boolean).join(' '),
    }
    case 'server-stopped': return { tone, title: `${name} stopped`, body: 'It saved and shut down.' }
    case 'server-crashed': {
      const title = e.how === 'start-failed' ? `${name} couldn't start` : e.how === 'gave-up' ? `${name} keeps crashing` : `${name} crashed`
      const next = e.how === 'restarting' ? 'Starting it again.' : e.how === 'gave-up' ? "It was left off. Open it to see why." : 'Open it to see why.'
      return { tone, title, body: [e.detail, next].filter(Boolean).join(' ') }
    }
    case 'server-restarting': return { tone, title: `${name} restarts in ${plural(e.minutes, 'minute')}`, body: e.reason ? `Restarting ${e.reason}.` : 'A planned restart.' }
    case 'server-saved': return { tone, title: `${name} saved the world`, body: '' }
    case 'player-joined': return { tone, title: `${e.player} joined`, body: `${name}${onlineText(e.online)}` }
    case 'player-left': return { tone, title: `${e.player} left`, body: `${name}${onlineText(e.online)}` }
    case 'backup-done': return { tone, title: `Backed up ${name}`, body: e.detail || '' }
    case 'backup-failed': return { tone, title: `Backup of ${name} didn't work`, body: e.detail || 'Open the Saves tab to try again.' }
    case 'update-available': {
      const what = e.what === 'server' ? `An update for the ${gameName} server` : e.what === 'mods' ? `Mod updates for ${gameName}` : `A ${gameName} update`
      const names = e.names?.length ? `${e.names.slice(0, 3).join(', ')}${e.names.length > 3 ? ` and ${e.names.length - 3} more` : ''}.` : ''
      return { tone, title: `${what} is out`, body: [e.version ? `Version ${e.version}.` : '', names, e.what === 'mods' ? '' : 'Mods may need an update too.'].filter(Boolean).join(' ') }
    }
    case 'mod-problem': return { tone, title: e.mod ? `Problem with ${e.mod}` : 'A mod has a problem', body: e.detail }
  }
}

// ── Discord ────────────────────────────────────────────────────────────────

export interface DiscordEmbed {
  title?: string
  description: string
  color: number
  timestamp?: string
  footer?: { text: string }
}

// Discord's markdown would turn names like _bob_ into italics, and a name can't ping anyone
// ([text](link) would make a masked link; @ gets a zero-width space so it can't be a mention)
export const escapeDiscord = (s: string) => s.replace(/([\\*_~`|>\[\]])/g, '\\$1').replace(/@/g, '@\u200b')

const bold = (s: string) => `**${escapeDiscord(s)}**`
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``

const EMBED_COLOR: Record<AlertEvent['kind'], number> = {
  'server-started': MOCHA_EMBED.blue,
  'server-ready': MOCHA_EMBED.green,
  'server-stopped': MOCHA_EMBED.overlay,
  'server-crashed': MOCHA_EMBED.red,
  'server-restarting': MOCHA_EMBED.yellow,
  'server-saved': MOCHA_EMBED.teal,
  'player-joined': MOCHA_EMBED.blue,
  'player-left': MOCHA_EMBED.overlay,
  'backup-done': MOCHA_EMBED.teal,
  'backup-failed': MOCHA_EMBED.red,
  'update-available': MOCHA_EMBED.yellow,
  'mod-problem': MOCHA_EMBED.peach,
}

// One alert as a Discord embed. The wording follows Knox Launcher's posts, so a PZ server's
// channel reads the same as before
export function discordEmbed(e: AlertEvent, gameName: string, at = Date.now()): DiscordEmbed {
  const name = bold(serverOf(e, gameName))
  const description = (() => {
    switch (e.kind) {
      case 'server-started': return `⏳ ${name} is starting`
      case 'server-ready': return [
        `🟢 ${name} is ${e.back ? 'back ' : ''}online`,
        e.joinCode ? `Join code: ${code(e.joinCode)}` : '',
        e.address ? `Join at ${code(e.address)}` : '',
      ].filter(Boolean).join('\n')
      case 'server-stopped': return `🔴 ${name} was stopped`
      case 'server-crashed':
        return e.how === 'start-failed' ? `⚠️ ${name} couldn't start. The host needs to take a look.`
          : e.how === 'gave-up' ? `💥 ${name} keeps crashing, so it was left off. The host needs to take a look.`
          : e.how === 'restarting' ? `💥 ${name} crashed, restarting it...`
          : `💥 ${name} crashed`
      case 'server-restarting': return `🔄 ${name} restarts in ${plural(e.minutes, 'minute')}${e.reason ? ` ${escapeDiscord(e.reason)}` : ''}`
      case 'server-saved': return `💾 ${name} saved the world`
      case 'player-joined': return `➡️ ${escapeDiscord(e.player)} joined${onlineText(e.online)}`
      case 'player-left': return `⬅️ ${escapeDiscord(e.player)} left${onlineText(e.online)}`
      case 'backup-done': return `🗄️ ${name} was backed up`
      case 'backup-failed': return `⚠️ The backup of ${name} didn't work`
      case 'update-available': {
        const what = e.what === 'server' ? `A server update for ${escapeDiscord(gameName)}` : e.what === 'mods' ? `Mod updates for ${escapeDiscord(gameName)}` : `A ${escapeDiscord(gameName)} update`
        const names = e.names?.length ? `\n${e.names.slice(0, 10).map(n => `• ${escapeDiscord(n)}`).join('\n')}${e.names.length > 10 ? `\n…and ${e.names.length - 10} more` : ''}` : ''
        return `📦 ${what} is out${e.version ? ` (${escapeDiscord(e.version)})` : ''}${names}`
      }
      case 'mod-problem': return `🧩 ${e.mod ? `${bold(e.mod)}: ` : ''}${escapeDiscord(e.detail)}`
    }
  })()
  return { description: description.slice(0, 4000), color: EMBED_COLOR[e.kind], timestamp: new Date(at).toISOString(), footer: { text: gameName.slice(0, 100) } }
}

// A burst of joins and leaves on one server as a single embed:
// "➡️ alice, bob joined · ⬅️ carol left (3 players online)"
export function playerBurstEmbed(events: Array<Extract<AlertEvent, { kind: 'player-joined' | 'player-left' }>>, gameName: string, at = Date.now()): DiscordEmbed {
  if (events.length === 1) return discordEmbed(events[0], gameName, at)
  // the last word per player wins: joined then left within the window reads "left"
  const last = new Map<string, 'player-joined' | 'player-left'>()
  for (const e of events) { last.delete(e.player); last.set(e.player, e.kind) }
  const joined = [...last].filter(([, k]) => k === 'player-joined').map(([p]) => escapeDiscord(p))
  const left = [...last].filter(([, k]) => k === 'player-left').map(([p]) => escapeDiscord(p))
  const list = (names: string[]) => names.length > 15 ? `${names.slice(0, 15).join(', ')} and ${names.length - 15} more` : names.join(', ')
  const online = [...events].reverse().find(e => e.online !== undefined)?.online
  const lines = [
    joined.length ? `➡️ ${list(joined)} joined` : '',
    left.length ? `⬅️ ${list(left)} left` : '',
  ].filter(Boolean)
  const head = events[0].serverName ? `${bold(events[0].serverName)}\n` : ''
  return {
    description: `${head}${lines.join('\n')}${online !== undefined ? `\n${plural(online, 'player')} online` : ''}`.slice(0, 4000),
    color: joined.length >= left.length ? MOCHA_EMBED.blue : MOCHA_EMBED.overlay,
    timestamp: new Date(at).toISOString(),
    footer: { text: gameName.slice(0, 100) },
  }
}

// "Send test message"
export function testEmbed(label: string, appName: string, at = Date.now()): DiscordEmbed {
  return {
    description: `👋 ${bold(label)} is connected to ${escapeDiscord(appName)}. Server updates will show up in this channel.`,
    color: MOCHA_EMBED.mauve,
    timestamp: new Date(at).toISOString(),
  }
}

// The JSON body Discord gets: up to 10 embeds, never pinging anyone
export function webhookBody(embeds: DiscordEmbed[], username: string): string {
  return JSON.stringify({ username: username.slice(0, 80), embeds: embeds.slice(0, 10), allowed_mentions: { parse: [] } })
}
