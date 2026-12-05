# Third-party notices

Kestrel's Nest is built with the open-source software below. This file lists what ends up in
the app people download, with each project's license. Tools that are only used to build or test
the app (TypeScript, Vite, Vitest, electron-builder and their dependencies) are not shipped and
are not listed here.

## Shipped in the app

### Electron 44 (and the Chromium and Node.js inside it)
- License: MIT. Copyright (c) Electron contributors, Copyright (c) 2013-2020 GitHub Inc.
- https://github.com/electron/electron
- Every build carries Electron's license as `LICENSE.electron.txt` and the licenses of Chromium,
  Node.js and the libraries they use as `LICENSES.chromium.html`, next to the program.

### React, React DOM, scheduler (18.3)
- License: MIT. Copyright (c) Facebook, Inc. and its affiliates.
- https://github.com/facebook/react

### use-sync-external-store
- License: MIT. Copyright (c) Meta Platforms, Inc. and affiliates.
- https://github.com/facebook/react

### Zustand (4.5)
- License: MIT. Copyright (c) 2019 Paul Henschel.
- https://github.com/pmndrs/zustand

### Lucide icons (lucide-react 0.316)
- License: ISC. Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of
  Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.
- https://github.com/lucide-icons/lucide

### Tailwind CSS (3.4), for the generated stylesheet
- License: MIT. Copyright (c) Tailwind Labs, Inc.
- https://github.com/tailwindlabs/tailwindcss

### Catppuccin (the Mocha color palette)
- License: MIT. Copyright (c) 2021 Catppuccin.
- https://github.com/catppuccin/catppuccin
- Only the color values are used.

## Used but not shipped

These are downloaded or loaded while the app runs, from their own sites, under their own
licenses. They are not part of this repository or of the app's downloads.

- **JetBrains Mono** font (bundled through @fontsource/jetbrains-mono). SIL Open Font License 1.1.
- **SteamCMD**, downloaded from Valve on first use, under Valve's terms.
- **Game servers**, mods and mod loaders (BepInEx, NeoModLoader, tModLoader, SML and others),
  downloaded from where their makers publish them, under each one's own terms.
- **.NET runtime** (for tModLoader), downloaded from Microsoft. MIT.

## The MIT license

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## The ISC license

Permission to use, copy, modify, and/or distribute this software for any purpose with or
without fee is hereby granted, provided that the above copyright notice and this permission
notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
