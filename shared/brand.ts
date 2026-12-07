// Everything brand-related lives here and only here (docs/NAMING.md has the rename checklist).
// No Node, Electron or DOM in here, both processes and the tests import it.
//
// Two kinds of values:
// - Display (name, shortName, projectUrl): change any time, nothing breaks.
// - releaseSigner, checksumsKey: installed copies only take updates signed with these (Windows:
//   the name on the certificate; Linux: the key that signs SHA256SUMS.txt), so after the first
//   release a new one needs one last release signed with the old one (docs/SIGNING.md).
// - Identity (appId, dataFolderName, protocol, exeName, desktopFile, runKeyValue, fileTag,
//   shareCodePrefix, windowsToolsFolder): where people's settings live, what join links and
//   share codes look like, the names of files the app leaves in game folders. Free to change
//   until the first public release; after that, keep them even if the display name changes
//   (or write a migration), or people lose their settings and old links stop working.

export const BRAND = {
  // what people see: window title, dialogs, "Start <name> with Windows"
  name: "Kestrel's Nest",
  // short form for tight spots (title bar, tray)
  shortName: "Kestrel's Nest",
  // electron-builder appId and the Windows AppUserModelID
  appId: 'dev.3hz.kestrelsnest',
  // the folder under %APPDATA% / ~/.config the app keeps its own settings in (Electron's
  // userData), and under %LOCALAPPDATA% / ~/.local/share for tools it downloads (SteamCMD)
  dataFolderName: 'kestrels-nest',
  // custom URL scheme for join links (<protocol>://join/<share code>, shared/links.ts). Also in
  // package.json build.protocols (the Linux .desktop MimeType); a test checks they match
  protocol: 'kestrelsnest',
  // the exe's file name without .exe (package.json build.executableName)
  exeName: 'kestrels-nest',
  // the Linux .desktop file name (autostart and the AppImage's own)
  desktopFile: 'kestrels-nest.desktop',
  // the value under HKCU\...\Run for "start with Windows"
  runKeyValue: 'KestrelsNest',
  // where releases are published, for the updater. null = no releases yet: the updater
  // says there's nothing to check instead of asking GitHub
  releases: { owner: 'Naftaliro', repo: 'kestrels-nest' } as null | { owner: string; repo: string },
  // the publisher name on the code-signing certificate Windows updates must carry (CN and O;
  // core/main/platform/winScripts.ts signedByUs). The same signer as Knox Launcher (decided
  // 2026-12-05; docs/SIGNING.md). It must equal the name Azure puts on the certificate, exactly
  releaseSigner: 'Mitchell Berg',
  // the public half of the key that signs each release's SHA256SUMS.txt (Ed25519, base64url "x",
  // made by scripts/checksums-key.mjs; core/main/updater/checksumSignature.ts). The Linux
  // AppImage updater installs nothing whose checksums aren't signed by it, and the release
  // workflow refuses to make a release while it's null. Like releaseSigner: installed copies only
  // trust the key they shipped with, so a new key needs one release signed with the old one
  // (made 2026-12-07; the private half is the CHECKSUMS_SIGNING_KEY secret, also in Naftaliro/worldbox-suite,
  // which signs its mods checksum with it: games/worldbox/main/packs.ts)
  checksumsKey: 'sXlKV99T7pif32jvnp7t5Fyi7InI2yCgB2y8R_Iagtk' as null | string,
  // sent as the User-Agent on the app's own https requests
  userAgent: 'kestrels-nest-app',
  // the project's page, named in the User-Agent mod sites see (Thunderstore asks clients to
  // identify themselves)
  projectUrl: 'https://github.com/Naftaliro/kestrels-nest',
  // the website's join page (kestrel-site join/): https://.../join/#<code> is a link chat apps make
  // clickable (they don't for <protocol>://), and the page hands it to the app. The code is in the
  // fragment, so it never reaches the web server. null = the site isn't published yet: the app
  // then only offers the app link. Display value, can change any time
  joinPageUrl: null as null | string,
  // the prefix of the share codes people paste ("KN1.<data>.<check>"); the 1 is the format version
  shareCodePrefix: 'KN1',
  // in the names of files the app leaves next to a game's own (backups like
  // default.txt.kestrels-nest-backup, mod lists, install records), so they can be found later
  fileTag: 'kestrels-nest',
  // a User-Agent product token (no spaces or quotes allowed there)
  uaProduct: 'KestrelsNest',
  // folder name under C:\ on Windows for tools the user may want to find (SteamCMD)
  windowsToolsFolder: 'C:\\KestrelsNest',
} as const

export type Brand = typeof BRAND

// What the app calls itself to mod sites and APIs: "<name>/<version> (+<project page>)"
export function userAgentFor(version: string): string {
  return `${BRAND.uaProduct}/${version} (+${BRAND.projectUrl})`
}
