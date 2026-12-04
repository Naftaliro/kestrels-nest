"""scripts/build_mods_zip.py: the release's mods zip and its sha256."""

import hashlib
import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("build_mods_zip", REPO / "scripts" / "build_mods_zip.py")
bmz = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bmz)


def fake_repo(root: Path, version: str = "1.2.4") -> Path:
    """A folder shaped like the suite (not a git checkout, so files are walked)."""
    hub = root / "mods" / "SuiteHub"
    (hub / "Code").mkdir(parents=True)
    (hub / "mod.json").write_text(json.dumps({"name": "SuiteHub", "version": version}), encoding="utf-8")
    (hub / "Code" / "Main.cs").write_text("// hub", encoding="utf-8")
    (hub / "bin").mkdir()
    (hub / "bin" / "SuiteHub.dll").write_bytes(b"MZ")
    (hub / "notes.txt").write_text("not shipped", encoding="utf-8")
    (root / "mods" / "Directory.Build.props").write_text("<Project/>", encoding="utf-8")
    age = root / "expansions" / "ModernAge" / "Locales"
    age.mkdir(parents=True)
    (age / "en.json").write_text("{}", encoding="utf-8")
    (root / "expansions" / "ModernAge" / "mod.json").write_text(json.dumps({"name": "ModernAge", "version": version}), encoding="utf-8")
    (root / "app").mkdir()
    (root / "app" / "package.json").write_text("{}", encoding="utf-8")
    return root


class BuildModsZipTest(unittest.TestCase):
    def test_zip_has_only_the_mod_files_and_a_matching_sha256(self):
        with tempfile.TemporaryDirectory() as t:
            repo = fake_repo(Path(t) / "repo")
            out = Path(t) / "dist"
            zip_path, sha_path, digest = bmz.build(repo, out, "v1.2.4")
            self.assertEqual(zip_path.name, "WorldBoxSuite-mods-1.2.4.zip")
            self.assertEqual(sha_path.name, "WorldBoxSuite-mods-1.2.4.zip.sha256")
            with zipfile.ZipFile(zip_path) as z:
                self.assertEqual(sorted(z.namelist()), [
                    "expansions/ModernAge/Locales/en.json",
                    "expansions/ModernAge/mod.json",
                    "mods/SuiteHub/Code/Main.cs",
                    "mods/SuiteHub/mod.json",
                ])
            self.assertEqual(hashlib.sha256(zip_path.read_bytes()).hexdigest(), digest)
            self.assertEqual(sha_path.read_text(encoding="ascii"), f"{digest}  WorldBoxSuite-mods-1.2.4.zip\n")

    def test_same_files_give_the_same_zip(self):
        with tempfile.TemporaryDirectory() as t:
            repo = fake_repo(Path(t) / "repo")
            _, _, a = bmz.build(repo, Path(t) / "a")
            (repo / "mods" / "SuiteHub" / "mod.json").touch()
            _, _, b = bmz.build(repo, Path(t) / "b")
            self.assertEqual(a, b)

    def test_tag_must_match_the_suite_version(self):
        with tempfile.TemporaryDirectory() as t:
            repo = fake_repo(Path(t) / "repo", "1.2.4")
            with self.assertRaises(SystemExit):
                bmz.build(repo, Path(t) / "dist", "v1.2.5")

    def test_the_real_suite_builds(self):
        with tempfile.TemporaryDirectory() as t:
            zip_path, _, _ = bmz.build(REPO, Path(t))
            with zipfile.ZipFile(zip_path) as z:
                names = z.namelist()
            self.assertIn("mods/SuiteHub/mod.json", names)
            self.assertTrue(all(n.split("/")[0] in ("mods", "expansions") for n in names))
            self.assertFalse(any("/bin/" in n or "/obj/" in n for n in names))


if __name__ == "__main__":
    unittest.main()
