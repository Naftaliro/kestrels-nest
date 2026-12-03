// What Project Zomboid's server needs from the OS that's done differently on Windows and
// Linux. One object per OS (windows.ts, linux.ts), picked in index.ts. The generic parts
// (killing a process tree, PIDs, SteamCMD) are the core platform's.

export interface ServerLaunch {
  // letters, digits, _ and - only (getServerName)
  serverName: string
  // the game server install
  serverDir: string
  // the server's data folder, the game gets it as -cachedir
  dataPath: string
  adminPassword: string
  // managed servers: the profile's memory in MB. Passthrough ones keep the game's own setting
  memoryMb?: number
  // a line for the server's console in the app
  log: (line: string) => void
}

export interface PzServerPlatform {
  // Why this server can't be started with these values, null when it can
  launchProblem(o: { adminPassword: string; dataPath: string }): string | null
  // Start the server. Its process shows up in findServerPids a few seconds later
  launchServer(o: ServerLaunch): Promise<void>
  // Every running game server of this user that has a -servername, keyed by that name.
  // With two copies of one server, the one that started first
  findServerPids(): Promise<Map<string, number>>
  isPidAlive(pid: number): Promise<boolean>
  killTree(pid: number): Promise<void>
  // The console window a server runs in, looked up while the server is still there (Windows).
  // null when there's none or it isn't ours
  consoleWindowOf(serverPid: number): Promise<number | null>
  // Close the console windows left behind by this server's crashes and failed starts
  closeConsoleWindows(serverName: string): Promise<void>
  // Type a command into the server's console, for when RCON isn't answering. false when
  // there's no way to reach it
  sendConsoleCommand(serverName: string, text: string): Promise<boolean>
  // The last lines the server printed outside its log, for a start that went wrong. Empty
  // when it has a window of its own to read them in
  lastOutput(serverName: string, serverDir: string): string[]
  // Keep that output from growing forever while the server runs
  trimOutput(serverName: string, serverDir: string): void
  // Where to read what a server printed, for the message after it closed while starting or
  // never got going
  outputHint(serverName: string, serverDir: string, when: 'closed' | 'never-started'): string
  // The player's Zomboid folder for the game found here, when it isn't the usual one (Linux:
  // Flatpak or Snap Steam, or the Windows game through Proton). null = the usual one
  gameDataFolder(gameDir: string, library: string): string | null
}
