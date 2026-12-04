// Everything brand-related lives here and only here. The product has no final name yet
// (docs/NAMING.md): renaming it is this file plus package.json's name/productName/appId,
// the icons and the repo. No Node, Electron or DOM in here, both processes and the tests
// import it.

export const BRAND = {
  // what people see: window title, dialogs, "Start <name> with Windows"
  name: 'GameHub (working name)',
  // short form for tight spots (title bar, tray)
  shortName: 'GameHub',
  // electron-builder appId and the Windows AppUserModelID
  appId: 'dev.3hz.gamehub',
  // the folder under %APPDATA% / ~/.config the app keeps its own settings in (Electron's
  // userData), and under %LOCALAPPDATA% / ~/.local/share for tools it downloads (SteamCMD)
  dataFolderName: 'gamehub',
  // custom URL scheme for join links (<protocol>://join/<share code>, shared/links.ts). Also in
  // package.json build.protocols (the Linux .desktop MimeType); a test checks they match
  protocol: 'gamehub',
  // the exe's file name without .exe (package.json build.executableName)
  exeName: 'gamehub',
  // the Linux .desktop file name (autostart and the AppImage's own)
  desktopFile: 'gamehub.desktop',
  // the value under HKCU\...\Run for "start with Windows"
  runKeyValue: 'GameHub',
  // where releases are published, for the updater. null = no releases yet: the updater
  // says there's nothing to check instead of asking GitHub
  releases: null as null | { owner: string; repo: string },
  // the publisher name on the code-signing certificate Windows updates must carry (CN and O;
  // core/main/platform/winScripts.ts signedByUs). Inherited from Knox Launcher: confirm it is
  // the signer for this product before turning releases on
  releaseSigner: 'Mitchell Berg',
  // sent as the User-Agent on the app's own https requests
  userAgent: 'gamehub-app',
  // the project's page, named in the User-Agent mod sites see (Thunderstore asks clients to
  // identify themselves). A placeholder until the repo is public
  projectUrl: 'https://github.com/OWNER/gamehub',
  // the prefix of the share codes people paste ("GH1:...")
  shareCodePrefix: 'GH1',
  // folder name under C:\ on Windows for tools the user may want to find (SteamCMD)
  windowsToolsFolder: 'C:\\GameHub',
} as const

export type Brand = typeof BRAND

// What the app calls itself to mod sites and APIs: "<name>/<version> (+<project page>)"
export function userAgentFor(version: string): string {
  return `${BRAND.shortName}/${version} (+${BRAND.projectUrl})`
}
