// Where the game keeps the player's own things (for "use a world from my game" and the
// player's tModLoader mod list). The app reads these and only ever writes the player's
// tModLoader enabled.json (Mods tab, with a backup first). Pure.
//
//   Windows  Documents\My Games\Terraria\Worlds            vanilla worlds (and Players\)
//            Documents\My Games\Terraria\tModLoader\        tModLoader (stable): Worlds\, Mods\enabled.json, ModConfigs\
//            Documents\My Games\Terraria\tModLoader-preview\  the preview branch
//   Linux    $XDG_DATA_HOME/Terraria (~/.local/share/Terraria) with the same folders inside
//            (Terraria and tModLoader are native Linux builds: no Proton prefix)
//   Steam Cloud worlds live in Steam's userdata/<account>/105600/remote/worlds: the game
//            copies them down when it runs; the app doesn't read them.

export interface ClientFolders {
  root: string
  worlds: string
  tml: string
  tmlWorlds: string
  tmlMods: string
  tmlEnabled: string
  tmlModConfigs: string
  tmlPreview: string
}

export function clientFolders(os: 'win32' | 'linux' | 'darwin', home: string, o: { documents?: string; xdgDataHome?: string } = {}): ClientFolders {
  const sep = os === 'win32' ? '\\' : '/'
  const j = (...p: string[]) => p.map((x, i) => (i ? x.replace(/^[\\/]+|[\\/]+$/g, '') : x.replace(/[\\/]+$/, ''))).join(sep)
  let root: string
  if (os === 'win32') root = j(o.documents || j(home, 'Documents'), 'My Games', 'Terraria')
  else if (os === 'darwin') root = j(home, 'Library', 'Application Support', 'Terraria')
  else root = j(o.xdgDataHome && o.xdgDataHome.startsWith('/') ? o.xdgDataHome : j(home, '.local', 'share'), 'Terraria')
  const tml = j(root, 'tModLoader')
  return {
    root, worlds: j(root, 'Worlds'), tml, tmlWorlds: j(tml, 'Worlds'), tmlMods: j(tml, 'Mods'), tmlEnabled: j(tml, 'Mods', 'enabled.json'),
    tmlModConfigs: j(tml, 'ModConfigs'), tmlPreview: j(root, 'tModLoader-preview'),
  }
}
