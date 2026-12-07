# Going public

What has to happen before the repo goes public on GitHub, and what was checked. Audit done
2026-12-05 on main 59088b4 (branch `public-ready`). Nothing has been pushed or published.

## Decisions for the owner

1. ~~License.~~ Decided 2026-12-05: **MIT**, like Knox Launcher and the WorldBox Suite.
   `LICENSE` is in the repo, `package.json` and the README say MIT.
2. ~~History: push it all, or start fresh.~~ Decided 2026-12-06: **push the full history.**
   The rest of this item is why it was a question. No passwords, keys or tokens are in any commit (see
   "What was checked"). The history does have personal bits that are already cleaned up in the
   files: the signer's real name (needed anyway, see 3), local paths of this PC, real WorldBox
   save names, and test names built on the owner's first name. Options:
   - push the full history (honest, keeps blame; those bits stay visible in old commits), or
   - make the public repo from one squashed commit of the cleaned tree (the private repo keeps
     the history).
3. **The signer's real name** is in `shared/brand.ts` (`releaseSigner`), `docs/SIGNING.md`, the
   updater tests and the release workflow's checks. It has to be there: Windows updates are
   checked against it, and it's printed in every signed file's signature anyway (Knox Launcher
   already ships it publicly). Just be aware it's public once the repo is.
4. ~~Internal test notes~~ Decided 2026-12-06: **keep them as they are for now** (the table
   below stays as a list of what could be tidied later).
5. ~~Google Fonts.~~ Done 2026-12-05: JetBrains Mono is bundled (`@fontsource/jetbrains-mono`,
   OFL), the CSP's font-src is `'self'` only, and the window makes no font requests.
6. ~~AppImage updates trust `SHA256SUMS.txt` (integrity, not authenticity).~~ Done 2026-12-06:
   the checksums are signed with an Ed25519 release key pinned in the app (docs/SIGNING.md, "The
   Linux release key"). Left: make the key (two minutes).
7. **SECURITY.md promises an answer within a week.** Change it if that's not realistic.

## License options (decided: MIT)

Whatever you pick, Knox Launcher and WorldBox Studio code was copied in, and both are MIT under
your own name, so any of these works.

| | MIT (what package.json says now) | GPL-3.0-or-later | MPL-2.0 |
|---|---|---|---|
| Anyone may use, change, share | yes | yes | yes |
| Someone ships a changed copy | may keep their changes closed, even sell it | must publish their whole app's source under the GPL | must publish changes to *our* files; their own new files can be closed |
| Contributors' code | MIT, easy to relicense later | GPL; relicensing later needs every contributor's OK | MPL, same as GPL on that |
| Same as Knox and WorldBox Suite | yes | no | no |

Your own mods later: they're separate works in their own repos, so they can have any license you
like (or follow a game's modding rules) whichever of these the app uses. The app's license only
reaches a mod that copies the app's code into it. If the worry is someone taking the app and
selling a closed copy, GPL stops that; if the goal is the most people using and borrowing from
it, MIT.

Not recommended: no license at all (people can read the code but legally can't use or change
it, and contributions get murky), or AGPL (only matters for hosted web services).

## Images and other people's things

- `build/icon.png` and `build/icon.svg`: ours (drawn for the app, Catppuccin colors, which are
  MIT). The only images in the repo.
- Game logos and header art: **not in the repo and not in the app.** The library shows the
  pictures from the user's own Steam install (`appcache/librarycache`), or a placeholder with
  the game's initials. Mod pictures come from Steam and Thunderstore at runtime.
- Screenshots for the README: take them with a throwaway profile. With games installed the
  library shows their Steam art; that's normal for a fan tool (the site already says the names
  are used only to say what the app works with), but a shot of the placeholder tiles avoids
  the question.
- `games/pz/local-mods/`: two tiny Project Zomboid fix mods written for Knox Launcher (our own
  code, no files from other mods).
- Third-party software shipped in the app: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).
  Everything shipped is MIT or ISC. Build-only tools include one MPL-2.0 package (lightningcss)
  and one CC-BY-4.0 data package (caniuse-lite); neither ends up in the app.

## Checklist at go-public time

The repo:
- [x] Create `<owner>/kestrels-nest` on GitHub (private first is fine, then flip it). Done 2026-12-07: Naftaliro/kestrels-nest, private, full history.
- [x] `LICENSE` (MIT), `package.json` and the README's License section (2026-12-05).
- [x] The notices ship with the app: `build.extraResources` copies `LICENSE` and
      `THIRD_PARTY_NOTICES.md` into the install's `resources` folder (Vite strips the libraries'
      license comments from the bundle, so this is where React's, Zustand's and Lucide's notices
      travel). Checked in a packaged Windows build 2026-12-05.
- [x] Add 2-3 screenshots under `docs/screenshots/` and link them in the README. Done 2026-12-07.
- [x] A last scan before the push (the notes stay, so expect hits in `docs/`; shipped code
      and tests should have none):
      `git grep -nE "Users[\\/]root|/home/ubuntu|KNTest|GHTest|DESKTOP-"`. Done 2026-12-07: only test-folder names in tests and fixtures; Steam IDs and IPs are made up or reserved; every commit uses the GitHub no-reply address.

`shared/brand.ts` (and its twins):
- [x] `projectUrl: 'https://github.com/<owner>/kestrels-nest'`. This turns on "open a GitHub
      issue" in Report a problem (`shared/report/report.ts` `projectIsPublic`), and it's what
      Thunderstore sees in the User-Agent. Done 2026-12-07.
- [x] `package.json` `"homepage"`: the same URL. Done 2026-12-07.
- [x] `releases: { owner: '<owner>', repo: 'kestrels-nest' }`. Until this is set the updater
      never looks and the release workflow refuses to make a release. Done 2026-12-07.
- [x] `releaseSigner`: exactly the name on the Azure certificate (docs/SIGNING.md step 6). Checked 2026-12-07: the certificate says CN=Mitchell Berg.
- [x] `checksumsKey` and the `CHECKSUMS_SIGNING_KEY` secret (docs/SIGNING.md, "The Linux
      release key"). Done 2026-12-07 (secret in this repo and in worldbox-suite).
- [ ] `joinPageUrl`: the website's join page once kestrel-site is published (optional; null
      keeps join links app-only).
- [x] Identity values freeze at the first public release: `appId` (`dev.3hz.kestrelsnest`, so
      make sure 3hz.dev is yours to use), `dataFolderName`, `protocol`, `exeName`,
      `desktopFile`, `runKeyValue`, `fileTag`, `shareCodePrefix`, `windowsToolsFolder`. Change
      any of them now or never (docs/NAMING.md).
- [ ] kestrel-site: `site.config.mjs` `releasesUrl` and the source link point at the new repo. Source link done 2026-12-07 (kestrel-site, local commit, not exported); `releasesUrl` once v0.1.0 is out.

GitHub settings:
- [x] Settings > Code security: turn on **Private vulnerability reporting** (SECURITY.md relies
      on it), secret scanning and push protection, Dependabot alerts.
- [x] Settings > Actions > General: "Require approval for all outside collaborators" for fork
      pull requests; default workflow permissions "Read repository contents".
- [x] Branch protection on `main`: pull requests only, CI must pass. Done 2026-12-07 when the repo went public: the three CI checks required, no force pushes or deletion, conversations resolved; admins may still push directly (one maintainer, no one else to approve a pull request).
- [x] Azure signing secrets (docs/SIGNING.md). (`ci.yml`'s actions are pinned to commits, like `release.yml`'s.) Done 2026-12-07 (scripts/azure-signing.ps1 finish).
- [x] Description, topics (game-server, mod-manager, electron...), and the website link. Description and topics done; the website link waits for kestrel-site.

First release: docs/SIGNING.md "Before the first Kestrel's Nest release", then
docs/RELEASE_CHECK.md.

## What was checked (2026-12-05)

Working tree and all 306 commits on every branch (`git log -p --all`, 11 MB of patches):

- **No secrets.** No private keys except `core/main/net/testOnlyCert.ts` (a self-signed
  certificate made for the tests, named TEST_ONLY; GitHub's secret scanning may flag it: mark it
  as a test value). No API keys, GitHub or Azure tokens, real Discord webhooks (only made-up
  ones in tests), `.env` or `.npmrc` tokens. Every password, DST cluster token and Steam id in
  the code is a test value (Steam ids are made up or Valve's well-known example). No files over
  1 MB were ever committed; the biggest tracked files are `package-lock.json` and a 210 KB
  WorldBox test fixture.
- **Commit authors** are all the GitHub noreply address. No co-author or tool credit lines.
- **Shipped code** has no local paths, PC names or real addresses. Fixed on this branch: the
  example in Project Zomboid's "Address friends join with" error (a public-looking IP address
  and playit tunnel name carried over from Knox) is now a documentation address and a made-up
  tunnel name.
- **Tests** used names built on the owner's first name as fake personal data for the report
  scrubber; now neutral names.
- **Docs**: `docs/VISION.md` and `docs/suite-release-asset/README.md` had `C:\Users\...` paths;
  `docs/RELEASE_CHECK.md` named this PC's screen; `docs/SIGNING.md` was written as a chat with
  the owner. All fixed.
- **CI**: `ci.yml` runs on `pull_request` (not `pull_request_target`) with a read-only token and
  no secrets, so fork pull requests can't reach anything; checkout no longer keeps the token.
  `release.yml` only runs on tags and by hand, and its secrets are only in the Windows signing
  step.

Still in the history (only matters if the full history is pushed, decision 2):

| What | First commit(s) |
|---|---|
| Signer's real name (by design, decision 3) | d8362d0, 2a66032, 94b141a, 747da22, 9dfd776 |
| The PZ example IP address and playit tunnel name (from Knox, whose repo already has them public) | d8362d0 |
| Local `C:\Users\...\dev` paths in VISION.md | 8b534e8 |
| A local worktree path in the suite patch README | 747da22 |
| Test names built on the owner's first name | 5b8dce1, ddbe0e0 |
| Real WorldBox save slot names | 4855306, 467fac7 (still in docs/WORLDBOX.md) |
| Screen size of this PC | 59088b4 |
| `C:\KNTest\...` / `C:\GHTest\...` test folder paths | many (still in the docs and some test fixtures) |

## Internal test notes

These are honest working notes: what was tested, how, and where the evidence is on the
developer's PC (`C:\KNTest\...`, `C:\GHTest\...`). Nothing secret, but they read as a lab
notebook.

| File | What's in it | Proposal |
|---|---|---|
| `docs/CORE_NOTES.txt` | per-branch smoke runs and screenshot folders | move out, or keep as a changelog without the folder paths |
| `docs/UX_NOTES.txt` | design review findings, before/after | keep (CONTRIBUTING points at it for the tone); drop the shot folder paths |
| `docs/POLISH.md` | polish pass log, CDP scripts on this PC | move out |
| `docs/LINUX_TEST.txt` | WSL Linux test log | generalise into a "testing on Linux" section, or move out |
| `docs/RELEASE_CHECK.md` | the release checklist plus a run table | keep (it's the procedure); drop the `C:\KNTest\rc` line |
| `docs/REVIEW.txt` | the code and security review, with fix commits | keep after the first release (all medium findings fixed; the open lows are design limits), or move out until then |
| `docs/VISION.md`, `docs/NAMING.md`, `docs/ROADMAP.md`, `docs/GAMES.md` | plans, other name ideas, branch names | keep; NAMING's list of rejected names is harmless |
| `docs/WORLDBOX.md` checks sections | in-game checks with real save slot names, "with the user's OK" | generalise: drop save names and evidence paths |
| Test-log sections of `docs/VALHEIM.md`, `PALWORLD.md`, `DST.md`, `SATISFACTORY.md`, `SEVENDAYS.md`, `TERRARIA.md`, `HEADLESS.md` | real-server runs with timings, ports, evidence folders | keep (they back up the research); generalise the folder paths |
| `docs/suite-release-asset/` | a patch for the worldbox-suite repo | move to worldbox-suite (it's that repo's change) and delete here |
| Test fixtures (`games/*/shared/fixtures`, `__fixtures__`) | real server logs from the test folders (`C:/KNTest/dst/...`) | keep: the paths are test folders, public IPs are already masked |
