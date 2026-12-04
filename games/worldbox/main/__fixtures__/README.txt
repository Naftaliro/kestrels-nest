Release pages for packs.test.ts, in the shape of GitHub's "latest release" API answer
(trimmed from the suite's real v1.2.3 release; version bumped to 1.3.0):
- release-with-mods-asset.json: has WorldBoxSuite-mods-1.3.0.zip and its .sha256 (plus a zip
  for another version, which must be ignored). The test fills in {{ZIP_SIZE}} and {{ZIP_DIGEST}}
  for the zip it builds, or drops the digest.
- release-old.json: no mods zip (every release up to 1.2.3): the source zip is used.
