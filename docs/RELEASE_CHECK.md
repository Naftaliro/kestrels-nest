# Release check (Windows installer)

Run before every release, on the packaged build (`npm run build:win`), with a throwaway
profile so nothing of a real install is touched. The scripts and shots of the last run are in
`C:\KNTest\rc`.

1. Note what's there first: an uninstall entry, `HKCU\Software\Classes\kestrelsnest` (export it),
   `%LOCALAPPDATA%\Programs\kestrels-nest`, shortcuts, and a hash list of
   `%APPDATA%\kestrels-nest` (the normal data folder).
2. Install silently: `KestrelsNest-Setup-<v>.exe /S`. No admin prompt; Start menu and desktop
   shortcuts; an uninstall entry ("Kestrel's Nest <v>", publisher from package.json).
3. Start it: `kestrels-nest.exe --user-data-dir=<throwaway>`. The setup guide shows, the games on
   this PC are found, stderr has no errors, and the join-link handler now points at the
   installed exe.
4. A join link while it runs: start a second copy with `kestrelsnest://join/<code>`. The second
   copy exits at once, the first comes to the front with the Join dialog and the code filled in.
   A link that isn't a join link is ignored on purpose (`shared/links.ts` `findJoinLink`).
5. Close it, uninstall silently (`Uninstall kestrels-nest.exe /S /currentuser`): the program
   folder, uninstall entry, shortcuts and the link handler are gone. The normal data folder is
   unchanged (hashes match). Put back the exported link-handler key if a dev build had it.

Screenshots: on a scaled screen (for example 3840x2160 at 150%), PowerShell screen captures are not
DPI-aware and show only part of the screen; measure window positions with a DPI-aware call or
from Electron itself, not from those captures.

## Runs

| Date | Version | Result |
|---|---|---|
| 2026-12-05 | 0.1.0 (unsigned, main 868f3c6+) | Pass. Install 6 s, 329 MB installed; setup guide and game detection; join link handed over to the open copy; clean uninstall; data folder untouched. Found: the Join error repeated "send it again and copy all of it" (fixed). The first window now also fits screens shorter than 800 px. Not covered: signing (no certificate yet), the in-app updater (no releases yet), "Start with Windows". |
| 2026-12-07 | 0.1.0 (signed CI build, run 47854424318) | Pass. Installer and installed exe "Valid", signed by Mitchell Berg through Azure Artifact Signing and timestamped; install 6 s, 324 MB; publisher "Naftaliro"; setup guide and game detection; no stderr errors; a join link to the running copy (second copy gone in 0.2 s) opened Join with the code filled in; clean uninstall, data folder untouched. Note for next time: the test link needs a code of the right shape (`KN1.` + 8 or more letters + `.` + 12 hex digits), anything else is ignored on purpose. Scripts and shots in `C:\KNTest\rc-signed`. |
