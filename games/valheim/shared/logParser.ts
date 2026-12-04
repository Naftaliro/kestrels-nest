// Parses Valheim dedicated server log lines (the -logFile output, stdout, or
// BepInEx/LogOutput.log). Line shapes come from a real run of build 27032955
// (Valheim 1.0.32, network version 42) and from strings in assembly_valheim.dll.
// See docs/VALHEIM.md "Log lines".

export type ValheimLogEvent =
  | { type: 'version'; version: string; network: number }
  | { type: 'savedir'; path: string }
  | { type: 'logfile'; path: string }
  /** "Game server connected": the manual's "up and running" line. A brand-new world still generates locations after this. */
  | { type: 'ready' }
  /** Backend registered ("Opened Steam server" / "Opened PlayFab server" with -crossplay). */
  | { type: 'listening'; backend: 'steam' | 'playfab' }
  /** "Loading: Done. Total seconds sinze ZNet start: N" (world fully loaded / generated). */
  | { type: 'worldLoaded'; seconds?: number }
  | { type: 'worldLoading'; world: string; requested: string; saveNumber?: number }
  | { type: 'worldGenerating' }
  /** Crossplay (PlayFab) session line, includes the join code friends can type. */
  | { type: 'joinCode'; code: string; address?: string; players: number }
  | { type: 'playerCount'; count: number; source: 'playfab' | 'connections' }
  | { type: 'playerConnecting'; id: string }
  | { type: 'handshake'; id: string }
  | { type: 'playerSpawned'; name: string; zdoid: string }
  | { type: 'playerDied'; name: string }
  | { type: 'playerDisconnected'; id: string }
  | { type: 'wrongPassword'; id: string }
  | { type: 'incompatibleVersion'; id: string; detail: string }
  | { type: 'notPermitted'; id: string }
  | { type: 'worldSaved'; ms?: number; saveNumber?: number }
  | { type: 'backupCreated'; detail: string }
  | { type: 'backupSkipped'; reason: string }
  | { type: 'legacyWorldMigrated' }
  | { type: 'worldLoadError'; message: string }
  | { type: 'badPassword'; message: string }
  /** Linux: crossplay's PlayFab Party library didn't load (libparty.so needs libpulse), so no join code comes. */
  | { type: 'crossplayUnavailable'; library: string }
  | { type: 'shutdown' }
  | { type: 'stopped' }
  | { type: 'bepinex'; version: string; process?: string }
  | { type: 'bepinexPackVersion'; version: string }
  | { type: 'pluginLoaded'; name: string; version: string; guid?: string }
  | { type: 'pluginsFound'; count: number }
  | { type: 'chainloaderDone'; loaded?: number; skipped?: number; failed?: number }
  | { type: 'modded'; value: boolean };

export interface ParsedLogLine {
  /** Raw timestamp text if present ("12/03/2026 12:02:49"). Locale dependent; do not rely on order of day/month. */
  timestamp?: string;
  /** BepInEx level/source prefix when the line came through BepInEx ("Info", "Unity Log"). */
  level?: string;
  source?: string;
  message: string;
  event?: ValheimLogEvent;
}

const BEPINEX_PREFIX = /^\[(Fatal|Error|Warning|Message|Info|Debug)\s*:\s*([^\]]+?)\s*\]\s?(.*)$/;
const TIMESTAMP_PREFIX = /^(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\s+\d{1,2}:\d{2}:\d{2}(?:\s?[AP]M)?):\s?(.*)$/;

type Rule = [RegExp, (m: RegExpMatchArray) => ValheimLogEvent | undefined];

const RULES: Rule[] = [
  [/^Game server connected\s*$/, () => ({ type: 'ready' })],
  [/^Opened (Steam|PlayFab) server\s*$/, (m) => ({ type: 'listening', backend: m[1] === 'Steam' ? 'steam' : 'playfab' })],
  [/^Session "(.*)" registered with join code (\S+)/, (m) => ({ type: 'joinCode', code: m[2], players: 0 })],
  [/^Loading: Done\. Total seconds sinze ZNet start: ([\d.]+)/, (m) => ({ type: 'worldLoaded', seconds: Number(m[1]) })],
  [/^Loading: Generating locations\s*$/, () => ({ type: 'worldGenerating' })],
  [/^Valheim version: (\S+) \(network version (\d+)\)/, (m) => ({ type: 'version', version: m[1], network: Number(m[2]) })],
  [/^Setting -savedir to: (.+?)\s*$/, (m) => ({ type: 'savedir', path: m[1] })],
  [/^Setting -logfile to: (.+?)\s*$/, (m) => ({ type: 'logfile', path: m[1] })],
  [/^ZNet\.LoadWorld: (.+) \((.+)\), save number (\d+)/, (m) => ({ type: 'worldLoading', world: m[1], requested: m[2], saveNumber: Number(m[3]) })],
  [/^Load world: (.+) \((.+)\)\s*$/, (m) => ({ type: 'worldLoading', world: m[1], requested: m[2] })],
  [/^Session "(.*)" with join code (\S+) and IP (\S+) is active with (\d+) player\(s\)/, (m) => ({ type: 'joinCode', code: m[2], address: m[3], players: Number(m[4]) })],
  // "{event} server \"{name}\" that has join code {code}, now {n} player(s)" (event: New session / Player joined / Player connection lost)
  [/^(.+?) server "(.*)" that has join code (\S*), now (\d+) player\(s\)/, (m) => ({ type: 'playerCount', count: Number(m[4]), source: 'playfab' })],
  [/^Connections (\d+) ZDOS:/, (m) => ({ type: 'playerCount', count: Number(m[1]), source: 'connections' })],
  [/^Got connection SteamID (\S+)/, (m) => ({ type: 'playerConnecting', id: m[1] })],
  [/^Got handshake from client (\S+)/, (m) => ({ type: 'handshake', id: m[1] })],
  [/^Got character ZDOID from (.+) : (-?\d+):(-?\d+)\s*$/, (m) =>
    m[2] === '0' && m[3] === '0' ? { type: 'playerDied', name: m[1] } : { type: 'playerSpawned', name: m[1], zdoid: `${m[2]}:${m[3]}` }],
  [/^Closing socket (\S+)/, (m) => ({ type: 'playerDisconnected', id: m[1] })],
  [/^Peer (\S+) has wrong password/, (m) => ({ type: 'wrongPassword', id: m[1] })],
  [/^Peer (\S+) has incompatible version(.*)$/, (m) => ({ type: 'incompatibleVersion', id: m[1], detail: m[2].replace(/^[,:\s]+/, '').trim() })],
  [/^Kicking player not in permitted list\s*(\S*)/, (m) => ({ type: 'notPermitted', id: m[1] ?? '' })],
  [/^(\S+) is blacklisted or not in whitelist/, (m) => ({ type: 'notPermitted', id: m[1] })],
  [/^World save \(5\/5\) done\. Total time \[(\d+)ms\]/, (m) => ({ type: 'worldSaved', ms: Number(m[1]) })],
  [/^World saved \(\s*([\d.]+)ms\s*\)/, (m) => ({ type: 'worldSaved', ms: Number(m[1]) })],
  [/^(?:World auto backup saved|Backup created in) ?(.*)$/, (m) => ({ type: 'backupCreated', detail: m[1].trim() })],
  [/^Skipping backup\.\s*(.*)$/, (m) => ({ type: 'backupSkipped', reason: m[1].trim() })],
  [/^Moved old World save into backup/, () => ({ type: 'legacyWorldMigrated' })],
  [/^(World load (?:error|failed).*|World db couldn't load correctly.*|WORLD SAVE DISABLED.*)$/, (m) => ({ type: 'worldLoadError', message: m[1] })],
  [/^Error bad password:?\s*(.*)$/, (m) => ({ type: 'badPassword', message: m[1].trim() })],
  [/^DllNotFoundException: (libParty\.so|libparty\.so)\b/, (m) => ({ type: 'crossplayUnavailable', library: m[1] })],
  [/^Shutting down\s*$/, () => ({ type: 'shutdown' })],
  [/^Net scene destroyed\s*$/, () => ({ type: 'stopped' })],
  [/^isModded: (True|False)/, (m) => ({ type: 'modded', value: m[1] === 'True' })],
  [/^BepInEx (\d+\.\d+\.\d+(?:\.\d+)?)\S* - (\S+)/, (m) => ({ type: 'bepinex', version: m[1], process: m[2] })],
  [/^User is running BepInExPack Valheim version (\S+)/i, (m) => ({ type: 'bepinexPackVersion', version: m[1] })],
  [/^Loading \[(.+) (\d[^\]]*)\](?:\s+\((.+)\))?\s*$/, (m) => (m[3] ? { type: 'pluginLoaded', name: m[1], version: m[2], guid: m[3] } : { type: 'pluginLoaded', name: m[1], version: m[2] })],
  [/^Chainloader startup complete(?: \((\d+) loaded, (\d+) skipped, (\d+) failed\))?/, (m) =>
    m[1] ? { type: 'chainloaderDone', loaded: Number(m[1]), skipped: Number(m[2]), failed: Number(m[3]) } : { type: 'chainloaderDone' }],
  [/^(\d+) plugins? to load/, (m) => ({ type: 'pluginsFound', count: Number(m[1]) })],
];

export function parseLogLine(raw: string): ParsedLogLine {
  let line = raw.replace(/\r$/, '');
  let level: string | undefined;
  let source: string | undefined;
  const bp = BEPINEX_PREFIX.exec(line);
  if (bp) {
    level = bp[1];
    source = bp[2];
    line = bp[3];
  }
  let timestamp: string | undefined;
  const ts = TIMESTAMP_PREFIX.exec(line);
  if (ts) {
    timestamp = ts[1];
    line = ts[2];
  }
  const message = line.replace(/^\s+/, '');
  const out: ParsedLogLine = { message };
  if (timestamp) out.timestamp = timestamp;
  if (level) out.level = level;
  if (source) out.source = source;
  for (const [re, make] of RULES) {
    const m = re.exec(message);
    if (m) {
      const ev = make(m);
      if (ev) out.event = ev;
      break;
    }
  }
  return out;
}

/** Pattern for core's readiness check: the manual's line. Prefer `isJoinable` with events for the stricter signal. */
export const READY_PATTERN = /Game server connected/;
/** Stricter: world finished loading/generating and the backend is registered. */
export const JOINABLE_PATTERN = /Opened (?:Steam|PlayFab) server|Session ".*" with join code|Loading: Done\. Total seconds/;

/** Splits a growing text buffer into complete lines; returns the leftover partial line. */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split(/\r?\n/);
  const rest = parts.pop() ?? '';
  return { lines: parts, rest };
}

export interface TrackedPlayer {
  id: string;
  name?: string;
  connectedAt: number;
  deaths: number;
}

export interface ServerState {
  ready: boolean;
  joinable: boolean;
  version?: string;
  network?: number;
  joinCode?: string;
  publicAddress?: string;
  players: TrackedPlayer[];
  /** Count reported by the server itself (PlayFab session or "Connections" stat), if seen. */
  reportedPlayerCount?: number;
  lastSaveAt?: number;
  stopping: boolean;
  stopped: boolean;
  modded?: boolean;
  bepinexVersion?: string;
  bepinexPackVersion?: string;
  /** From "Chainloader startup complete (N loaded, N skipped, N failed)". */
  pluginLoadResult?: { loaded: number; skipped: number; failed: number };
  plugins: Array<{ name: string; version: string }>;
  errors: string[];
}

/**
 * Folds log events into a live view of the server. Names are matched to ids
 * heuristically: Valheim logs the platform id on connect and the character
 * name on spawn, never both on one line, so the first unnamed connection that
 * completed a handshake gets the next spawned name.
 */
export class ServerStateTracker {
  readonly state: ServerState = { ready: false, joinable: false, players: [], stopping: false, stopped: false, plugins: [], errors: [] };

  constructor(private readonly now: () => number = () => Date.now()) {}

  feedLine(line: string): ValheimLogEvent | undefined {
    const ev = parseLogLine(line).event;
    if (ev) this.apply(ev);
    return ev;
  }

  apply(ev: ValheimLogEvent): void {
    const s = this.state;
    switch (ev.type) {
      case 'version': s.version = ev.version; s.network = ev.network; break;
      case 'ready': s.ready = true; break;
      case 'listening': case 'worldLoaded': s.ready = true; s.joinable = true; break;
      case 'joinCode':
        s.ready = true; s.joinable = true; s.joinCode = ev.code; s.reportedPlayerCount = ev.players;
        if (ev.address) s.publicAddress = ev.address;
        break;
      case 'playerCount': s.reportedPlayerCount = ev.count; break;
      case 'playerConnecting': case 'handshake': {
        if (!s.players.some((p) => p.id === ev.id)) s.players.push({ id: ev.id, connectedAt: this.now(), deaths: 0 });
        break;
      }
      case 'playerSpawned': {
        if (s.players.some((p) => p.name === ev.name)) break;
        const unnamed = s.players.find((p) => !p.name);
        if (unnamed) unnamed.name = ev.name;
        else s.players.push({ id: `name:${ev.name}`, name: ev.name, connectedAt: this.now(), deaths: 0 });
        break;
      }
      case 'playerDied': {
        const p = s.players.find((x) => x.name === ev.name);
        if (p) p.deaths++;
        break;
      }
      case 'playerDisconnected': s.players = s.players.filter((p) => p.id !== ev.id); break;
      case 'worldSaved': s.lastSaveAt = this.now(); break;
      case 'shutdown': s.stopping = true; break;
      case 'stopped': s.stopping = true; s.stopped = true; s.joinable = false; break;
      case 'modded': s.modded = ev.value; break;
      case 'bepinex': s.bepinexVersion = ev.version; break;
      case 'pluginLoaded': s.plugins.push({ name: ev.name, version: ev.version }); break;
      case 'bepinexPackVersion': s.bepinexPackVersion = ev.version; break;
      case 'chainloaderDone':
        if (ev.loaded !== undefined) s.pluginLoadResult = { loaded: ev.loaded, skipped: ev.skipped ?? 0, failed: ev.failed ?? 0 };
        if (ev.failed) s.errors.push(`${ev.failed} BepInEx plugin(s) failed to load`);
        break;
      case 'worldLoadError': s.errors.push(ev.message); break;
      case 'badPassword': s.errors.push(`Bad password: ${ev.message}`); break;
      case 'crossplayUnavailable': s.errors.push(`Crossplay library failed to load (${ev.library})`); break;
      default: break;
    }
  }

  get playerCount(): number {
    return this.state.reportedPlayerCount ?? this.state.players.length;
  }
}
