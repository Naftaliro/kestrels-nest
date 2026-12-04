# NeoModLoader notes

What the mods library relies on. Checked on 2026-11-29 against NeoModLoader 1.2.1.1 (commit
f6017bd, source at github.com/WorldBoxOpenMods/ModLoader) and WorldBox 0.51.2 (Steam build
19962337) on Windows.

## Where things live (constants/Paths.cs)

| What | Path |
|---|---|
| Game root (`GamePath`) | `<library>/steamapps/common/worldbox`. On macOS this is the folder that holds `worldbox.app`, because StreamingAssets sits 5 levels down at `worldbox.app/Contents/Resources/Data/StreamingAssets`. |
| The loader itself | `StreamingAssets/mods/NeoModLoader.dll`. `NeoModLoader_memload.dll` is accepted as a fallback name. |
| NML cache | `StreamingAssets/mods/NML/`. Holds `Assemblies/`, `CompiledMods/<UID>.dll`, `mod_compile_records.json`, `commit`, `tab_order_records.json` and `Assembly-CSharp-Publicized.dll`. |
| Mods (compiled from source) | `<GamePath>/Mods/<folder>/mod.json` + `Code/*.cs` |
| Workshop mods | `<GamePath>/../../workshop/content/1206560/<itemId>/` |
| BasicMod configs | `<persistentDataPath>/mods_config/<UID>.config` (the suite mods don't use this) |
| persistentDataPath | Windows: `%USERPROFILE%\AppData\LocalLow\mkarpenko\WorldBox`. macOS: `~/Library/Application Support/mkarpenko/WorldBox`, with the log in `~/Library/Logs/mkarpenko/WorldBox`. Linux: `$XDG_CONFIG_HOME/unity3d/mkarpenko/WorldBox`. |

## Which mods load (utils/ModInfoUtils.cs findAndPrepareMods)

1. NML scans `GamePath/Mods`, then `StreamingAssets/mods`, then the Workshop folder. For each
   subfolder it uses the top-level `mod.json`, or the first one found below it.
2. Archives in Mods (`.zip`, `.7z`, `.rar`, `.tar`, `.tar.gz`, `.mod`) are unpacked into
   `Mods/<UID>` and the archive is deleted.
3. The first folder with a given UID wins. Later ones log `Repeat Mod with <UID>`.
4. Folders whose names start with a dot are not skipped. That's why our install staging lives in
   `<GamePath>/.worldbox-studio-staging`, outside Mods.
5. Workshop BepInEx mods get linked into `BepInEx/plugins` through an elevated mklink. We only list
   them.

## Enabling and disabling: the answer

NML has a native switch: the `"disabled": true` flag per UID in
`NML/mod_compile_records.json` (`isModDisabled` / `setModDisabled`). NML's in-game Mod Manager
uses it, and so does the Mod Hub, which saves new downloads as disabled.

Moving folders into `Mods_Disabled` (what the Python Studio does) does work, because NML never
scans that folder. It's the wrong tool, though:
- NML's own manager can't see or re-enable those mods.
- Workshop mods can't be moved: Steam owns that folder and would download them again.
- The disabled copy goes stale, because the old updaters kept writing into whichever folder
  held it.

The new library uses the records flag (`setModsEnabled`). `migrateLegacyDisabled` moves
`Mods_Disabled/*` back into Mods and marks each one disabled. On the dev machine that's
`ModernAge`.

Facts about the records file:
- It's keyed by UID. Properties are snake_case (`mod_id`, `disabled`, `dependencies`,
  `optional_dependencies`, `compile_environment`, `timestamp`, `compile_timestamp`), written by
  Newtonsoft with 2-space indentation.
- The timestamps are .NET ticks, about 6.4e17, which is larger than 2^53. We keep them as exact
  text (see `nmlRecords.ts`).
- NML reads the file once at startup and rewrites all of it whenever it saves. Never edit it while
  the game runs; every write function refuses when WorldBox is running.
- An older install may have a legacy `NML/disabled_mods.txt` (one UID per line). NML folds it into
  the records and deletes it, and we do the same.

## When to clear the compile cache (doesModNeedRecompile)

NML recompiles a mod when any of these is true:
- there's no record or no `CompiledMods/<UID>.dll`;
- `compile_timestamp` is 0 or less;
- `compile_environment` changed (new game version or new NML symbols);
- the dependency lists changed;
- the newest `max(CreationTime, LastWriteTime)` of a source file is later than `timestamp`.
  `GameResources`, `GameResourcesReplace`, `AssetBundles`, `bin` and `obj` are ignored here, and
  so is anything matched by the mod's `.gitignore`;
- a dependency was compiled more recently.

Copying new files in sets a fresh CreationTime, so an update recompiles anyway. We also zero
`timestamp` and `compile_timestamp` for each mod we install (NML's `clearModCompileTimestamp`),
which forces a recompile on every platform. There's no need to delete `CompiledMods`.

## mod.json (api/ModDeclare.cs)

| Key | Meaning |
|---|---|
| `name` | Display name |
| `author` | Author |
| `version` | Version text |
| `description` | Description |
| `GUID` | Optional id |
| `RepoUrl` | Project link |
| `iconPath` | Icon file inside the mod folder |
| `Dependencies` | Required mods; a missing one fails the mod with "has missing dependencies:" |
| `OptionalDependencies` | Optional mods |
| `IncompatibleWith` | Mods that can't be on at the same time |
| `targetGameBuild` | Game build the mod was made for |
| `ModType` | `NEOMOD` (0), `COMPILED_NEOMOD` (1), `BEPINEX` (2) or `RESOURCE_PACK` (3) |
| `UsePublicizedAssembly` | Defaults to true |
| `tags` | Workshop tags |
| `steam_id` | Workshop item id |
| `ai_*` | Badge fields shown in the Mod Hub |

- **UID** is the `GUID`, or `author.name` when there's no GUID. It's normalized by
  `ParseDepenNameToPreprocessSymbol`: any non-letter/digit character up to U+0100 becomes `_`,
  and everything else is upper-cased. So `dev.3hz.worldbox.suitehub` becomes
  `DEV_3HZ_WORLDBOX_SUITEHUB`. Dependency names are normalized the same way.
- Newtonsoft reads the file, so comments and trailing commas are allowed.

## Installed version and updates

- **Installed version:** `NeoModLoader.dll` carries a normal Win32 version resource. For 1.2.1.1
  it reads ProductName `NeoModLoader`, FileVersion `1.2.1.1` and ProductVersion
  `1.2.1.1+<commit>`. A raw byte search finds HarmonyX's version block first, because NML
  embeds other assemblies, so `readPeVersion` walks the PE resource tree properly. NML also
  writes its commit to `NML/commit` each time it runs, and the log says
  `NeoModLoader Version: <commit>`.
- **Latest release:** `api.github.com/repos/WorldBoxOpenMods/ModLoader/releases/latest`. The
  tag is always `latest` and the version is the first line of the release notes. Each asset has
  a `digest: "sha256:..."`. The current asset sha256 is `1dfa185f…` and matches the installed
  dll, so "up to date" is simply a hash comparison.
- **Safe update:** `installNml` downloads through the injected fetch. It accepts only a
  `github.com/WorldBoxOpenMods/ModLoader/releases/download/` HTTPS URL. It checks the size,
  the sha256 against the API digest, and that the PE version resource says NeoModLoader. Then it
  writes a temp file, copies the old dll to `.bak` and renames the new one into place.
  `restoreNmlBackup` undoes it. NML re-extracts its embedded assemblies when the dll is newer
  than `NML/Assemblies`, so nothing else needs clearing.
- **NCMS:** the release notes say to remove `NCMS_memload.dll`. We only report that it's
  present.
- **Workshop:** NML also publishes itself as Workshop item 3080294469, and the README suggests
  subscribing for automatic updates. Unverified: where the game loads a Workshop copy of NML
  from, and which one wins if both exist. There's no Workshop folder on the dev machine.

## Experimental Mode

- NML's README says the game must run with Experimental Mode on. The game won't load native mods
  in `StreamingAssets/mods` without it.
- It isn't stored in PlayerPrefs: `HKCU\Software\mkarpenko\WorldBox` holds only Unity screen
  values.
- It's probably in `<persistentDataPath>/worldboxData`, which is base64 of encrypted data, so we
  can't read it or flip it.
- Detect it from Player.log instead: if `[NeoModLoader] Loading NeoModLoader.dll` appears, it's
  on. If NML is installed but that line is missing from a log written after NML was installed,
  tell the player to turn on Experimental Mode in the game settings and restart.
  `diagnostics.ts` reports this as `nml.running`.

## Player.log signals

These are listed at the top of `diagnostics.ts`. Notes:
- A successful load shows up as `NNN: Load Resources From Mod <Name> = t`, a timing line that
  NML's SmoothLoader prints, plus each suite mod's own `[Folder] Loaded vX`.
- The game version is the `Ver 0.51.2` line, or `Game Version:` in `logs/error_*.log`.
- NML prints its class list as `[NeoModLoader] <Type>` lines, and Unity prints memory-stat lines
  such as `Failed Allocations. Bucket layout:`. Neither is a problem; the old Python parser
  flagged both.

## Suite mod settings

- Since 1.2 each suite mod keeps its player files in `<persistentDataPath>/mods_config/<UID>/`
  (NML's own settings folder, keyed by the same UID; see `suiteData.ts` and any mod's
  `Code/SuiteData.cs`): `<folder lowercased>_config.json` (LinkedContinents:
  `linked_continents_config.json`; ApexFactions also `apexfactions_dragons_config.json`),
  EraChronicle's `chronicles/`, LinkedContinents' `portal_queue.json`. Steam Cloud only syncs
  `worldboxData`, `worldboxProgress`, `stats.json` and `saves/` (checked in
  `userdata/<id>/1206560/remotecache.vdf`), so this folder stays on the PC.
- Up to 1.1 they lived in `Mods/<Folder>`. On its first 1.2 start a mod copies them over
  (byte-checked), moves the originals into `Mods/<Folder>/.pre-1.2/` and writes
  `migrated.json` in its data folder. Workshop copies are never migrated from. The app reads the
  data folder first and falls back to the mod folder; it always writes the data folder.
- Floats are written as `2.0`. Enums and `KeyCode`s are written as numbers.
- The editor schema comes from the C# config classes in `Code/*.cs` (the class holding the
  `SuiteData.ReadPath(..., "x_config.json")` call): field types, defaults, enum members, and
  `// range a..b` or `"A", "B"` choice comments.

## The Workshop uploader (services/ModWorkshopService.cs, ui/ModUpload*.cs)

Checked against the same commit, f6017bd:
- Reached from the in-game mod list: click a loaded mod's icon 8 times, wait 3 seconds
  (`ModManagerRow.CountIconClick`). That opens the "Steam Workshop" window: Upload, Update, View
  Workshop, Clear Steam ID.
- Upload copies `FolderPath` (the folder the mod was loaded from) into
  `SaveManager.generateMainPath("workshop_upload_mod")<UID>`, skipping files and folders whose
  name starts with `.`, `bin`/`obj`/`Properties`/`packages*` folders, and folders the mod's
  `.gitignore` lists (files are not checked against `.gitignore`). It then writes its own
  `mod.json` there (the serialized `ModDeclare`).
- Title: the text box (defaults to `name`). Description: `name` + "Uploaded by NeoModLoader" +
  mod.json `description` + an authorship block from the AI disclosure window + NML's link. On an
  update NML keeps the Workshop page's text and only swaps the authorship block. Tags: `Mod`, the
  disclosure tag, and mod.json `tags` (categories from `CoreConstants.ModCategories`).
- Preview: the mod's `iconPath` image, with NML's disclosure badge drawn on (standard style:
  between 60 and 240 px wide, a third of the image), saved as `preview_tagged.png`; NML's logo
  when there's no icon.
- After a new upload or an update, `SaveModWorkshopId` writes `steam_id` into the mod's own
  `mod.json` through `ModDeclare.Save`, which rewrites the whole file. Tag toggles and the
  disclosure window save it the same way. The app's content hash ignores those keys
  (`canonicalModJson`) and installs keep them (`carryOverNmlKeys`).
