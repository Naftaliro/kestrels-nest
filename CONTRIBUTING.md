# Contributing

Thanks for wanting to help. Bug reports, fixes and new games are all welcome.

## Before you start

- **Bugs:** open an issue (the app's **Settings > Help > Report a problem** makes a good one,
  with private details taken out). Say which game and which OS.
- **Bigger changes** (a new game, a new feature): open an issue first so we can agree on the
  shape before you spend time on it.
- **Security problems:** not in an issue, see [SECURITY.md](SECURITY.md).

## Ground rules

- **No cheats.** No trainers, no memory editing, nothing that touches anti-cheat, and no games
  with kernel or online anti-cheat.
- **Mods come from where their authors publish them.** The app downloads them from the
  official source; it never rehosts other people's files.
- **Windows and Linux both matter.** If something can't work on one of them, the game's page
  should say so plainly, with a workaround if there is one.
- **Plain words.** Text people see is short, friendly and free of jargon. Read
  [docs/UX_NOTES.txt](docs/UX_NOTES.txt) for the tone.
- When the app works around something broken in a game or tool, label it **"Our fix"** in the
  UI (the existing CompatFix pattern).

## The code

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. In short:

- Each game lives in `games/<id>/`: `module.ts` (a pure descriptor), `main/`, `ui/`, `shared/`.
  New games are registered in `games/index.ts`, `main.ts`, `ui.ts`, `preload.ts` and
  `registry.test.ts`.
- Nothing the window loads (anything reachable from `core/ui/main.tsx`) may import `node:*`
  modules. `core/ui/windowBundle.test.ts` checks it.
- Every IPC channel has to be classified for headless use in `core/main/remote/channels.ts`
  (allow, deny or guard, with a reason). Then regenerate the docs table:
  `KN_WRITE_CHANNEL_TABLE=1 npx vitest run core/main/remote/channels.test.ts`.
- The app's name and identity come from `shared/brand.ts`. Never write the name by hand.
- Colors and components come from the design system in `core/ui/ds` (Catppuccin Mocha, dark
  only).
- Errors people see go through `errorText(e)` (`shared/errorText.ts`): a file in use, a full
  drive or no internet then reads as what to do, not as `EBUSY: resource busy or locked`.
- Files the app writes (settings, configs, anything in a game's folder) go through
  `writeFileAtomic` / `writeJsonAtomic` (`core/main/fsAtomic.ts`): never half written, and
  nothing left behind when the write fails.
- Long work that shouldn't be cut off by closing the app (a download, putting a backup back)
  runs inside `trackWork(kind, label, job)` (`core/main/mods/modWork.ts`), so closing asks first.
- Every control has a name a screen reader reads (its text, a `<label>`, or `aria-label`), and
  a card's heading level comes from `CardHeader` (it follows how deep the card is).

## Checks

```
npm ci
npx tsc --noEmit
npx vitest run
```

Both must pass. `.npmrc` turns off packages' install scripts, so Electron's own program isn't
downloaded by `npm ci`: before the first `npm run dev` (and after Electron is updated), get it
with `node node_modules/electron/install.js`. The typecheck, the tests and packaged builds
don't need it. For anything you can see, run it with `npm run dev` and look at it on a small
window (1280x800) as well as a big one. Use a throwaway profile
(`--user-data-dir=<some empty folder>`) and test copies of saves, never your real ones. Test
servers should be private or unlisted.

## Pull requests

- One change per pull request, with a short description of what and why.
- Update the docs in `docs/` when behavior changes.
- CI runs the typecheck and tests on Windows and Linux.

By sending a contribution you agree it's licensed under this project's license
([LICENSE](LICENSE)).
