# Suite release asset: the mods zip and its sha256

Kestrel's Nest installs and updates the WorldBox Suite mods from the suite's latest GitHub
release. Until now that meant GitHub's source zip (the "zipball"), which GitHub builds on the fly
and publishes no checksum for, so Kestrel's Nest could only check its size and what's in it.

These files make each suite release carry the mods on their own, with a checksum:

| Asset | What it is |
|-------|------------|
| `WorldBoxSuite-mods-<version>.zip` | `mods/` and `expansions/` at the top, only the files the game needs (the same filter WorldBox Studio uses for `resources/mod-packs`: `mod.json`, `icon.png`, `preview.png`, `Code/`, `Locales/`, `GameResources/`, `WebClient/`), only files git tracks. Reproducible: same commit, same bytes. |
| `WorldBoxSuite-mods-<version>.zip.sha256` | One line in `sha256sum` format: `<64 hex>  WorldBoxSuite-mods-<version>.zip` |

`<version>` is SuiteHub's version (`mods/SuiteHub/mod.json`), which the release tag must match
(`v1.2.4` = `1.2.4`).

What Kestrel's Nest does with them (`games/worldbox/main/packs.ts`, tests in `packs.test.ts`):
1. Reads the latest release. If it has both files (or the zip plus GitHub's own `digest` for it),
   it downloads the `.sha256` file, then the zip, checks the zip's size against the release and
   its sha256 against the `.sha256` file and GitHub's digest (they must all agree), and only then
   unpacks it. Any mismatch stops there: nothing is unpacked, and it does **not** fall back to
   the source zip.
2. A release without the mods zip (every release up to v1.2.3) uses the source zip as before,
   checked by size and contents.
3. What was used is written next to the unpacked mods (`suite-packs/<tag>/.source.json`); the
   Mods tab's version badge says whether the copy was checked against a sha256.

## Files here

| File | Goes to (in worldbox-suite) |
|------|------------------------------|
| `suite-release-asset.patch` | Everything below plus the `app.yml` change, as one patch for `git apply` |
| `build_mods_zip.py` | `scripts/build_mods_zip.py`: builds the zip and the `.sha256` |
| `test_build_mods_zip.py` | `tests/test_build_mods_zip.py`: runs in the existing CI (`python3 -m unittest discover -s tests`) |
| `mods-asset.yml` | `.github/workflows/mods-asset.yml` (optional): adds the two files to a release made before this, by hand from the Actions tab |

The `app.yml` change (only in the patch): the `release` job checks out the source, runs
`scripts/build_mods_zip.py --tag <tag> --out dist` and checks the result with `sha256sum -c`
before `gh release create ... dist/*`, so both files are in the draft release from the start.
One line is added to the release notes.

## How to apply

In a clean checkout of worldbox-suite, on a new branch (not main):

```
git switch -c release-mods-asset
git apply --check C:/Users/root/dev/gh-wt-worldbox-checks/docs/suite-release-asset/suite-release-asset.patch
git apply C:/Users/root/dev/gh-wt-worldbox-checks/docs/suite-release-asset/suite-release-asset.patch
python -m unittest tests.test_build_mods_zip
python scripts/build_mods_zip.py --out dist      # try it: dist/WorldBoxSuite-mods-<version>.zip(.sha256)
```

Then review and merge it the usual way. Pushing to the suite's `main` deploys, so when to do it
is the user's call. The new step only runs for `v*` tags.

Checked here (2026-12-04): the patch applies to worldbox-suite `f0ffd2a` (1.2.3) with
`git apply --check`; the four Python tests pass; the real repo builds a 566,746-byte zip with
237 files, twice with the same sha256; both workflow files parse as YAML; and Kestrel's Nest
unpacks that zip through the sha256 path. Not run on GitHub Actions (nothing was pushed).

To give v1.2.3 (already released) the files too: after the patch is on the default branch, run
the `mods-asset` workflow with tag `v1.2.3`. It builds from that tag's files and refuses to
replace files the release already has.
