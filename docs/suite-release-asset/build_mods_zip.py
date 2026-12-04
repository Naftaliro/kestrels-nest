#!/usr/bin/env python3
"""Build the suite's mods zip for a GitHub release, with its sha256.

    python3 scripts/build_mods_zip.py --out dist [--tag v1.2.4]

Writes two files into --out:
    WorldBoxSuite-mods-<version>.zip         mods/ and expansions/, the files the game needs
    WorldBoxSuite-mods-<version>.zip.sha256  "<sha256>  WorldBoxSuite-mods-<version>.zip"

Apps that install the suite from a release (Kestrel's Nest) download the zip, check it against
the .sha256 file (and GitHub's own digest of the asset) and only then unpack it. Releases without
these two files make those apps fall back to GitHub's source zip, which has no published checksum.

What goes in: for every mod folder in mods/ and expansions/, the same files WorldBox Studio
ships (app/package.json, extraResources): mod.json, icon.png, preview.png, Code/, Locales/,
GameResources/, WebClient/. Only files git tracks (no bin/, obj/ or local leftovers).

The zip is reproducible: entries sorted, fixed timestamps and permissions, so the same commit
always gives the same sha256.

The version is SuiteHub's (mods/SuiteHub/mod.json). With --tag, the tag must say the same
version (v1.2.4 = 1.2.4), or the script stops.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

ROOTS = ("mods", "expansions")
# per mod folder: these files, and everything under these folders
TOP_FILES = {"mod.json", "icon.png", "preview.png"}
TOP_DIRS = {"Code", "Locales", "GameResources", "WebClient"}
FIXED_TIME = (1980, 1, 1, 0, 0, 0)


def zip_name(version: str) -> str:
    return f"WorldBoxSuite-mods-{version}.zip"


def suite_version(repo: Path) -> str:
    text = (repo / "mods" / "SuiteHub" / "mod.json").read_text(encoding="utf-8-sig")
    version = json.loads(text).get("version")
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+(\.\d+)?[A-Za-z0-9.-]*", version):
        raise SystemExit(f"mods/SuiteHub/mod.json has no usable version: {version!r}")
    return version


def tracked_files(repo: Path) -> list[str] | None:
    """Files git tracks under mods/ and expansions/, or None outside a git checkout."""
    try:
        out = subprocess.run(["git", "-C", str(repo), "ls-files", "-z", "--", *ROOTS],
                             check=True, capture_output=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    return [p for p in out.decode("utf-8").split("\0") if p]


def walked_files(repo: Path) -> list[str]:
    files = []
    for root in ROOTS:
        base = repo / root
        if not base.is_dir():
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = [d for d in dirnames if d not in {"bin", "obj", ".vs"}]
            for name in filenames:
                files.append(Path(dirpath, name).relative_to(repo).as_posix())
    return files


def wanted(rel: str) -> bool:
    parts = rel.split("/")
    # <root>/<Mod>/<file> at least; files right in mods/ (Directory.Build.props) are build helpers
    if len(parts) < 3 or parts[0] not in ROOTS:
        return False
    if len(parts) == 3:
        return parts[2] in TOP_FILES
    return parts[2] in TOP_DIRS


def collect(repo: Path) -> list[str]:
    files = tracked_files(repo)
    if files is None:
        files = walked_files(repo)
    picked = sorted({f for f in files if wanted(f) and (repo / f).is_file()})
    if not any(f.startswith("mods/SuiteHub/") for f in picked):
        raise SystemExit("No mods/SuiteHub files found: is this the suite repo?")
    return picked


def build(repo: Path, out_dir: Path, tag: str | None = None) -> tuple[Path, Path, str]:
    version = suite_version(repo)
    if tag is not None and tag.lstrip("v") != version:
        raise SystemExit(f"Tag {tag} but mods/SuiteHub/mod.json says {version}")
    out_dir.mkdir(parents=True, exist_ok=True)
    name = zip_name(version)
    zip_path = out_dir / name
    tmp = out_dir / (name + ".tmp")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel in collect(repo):
            info = zipfile.ZipInfo(rel, date_time=FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            info.create_system = 3
            z.writestr(info, (repo / rel).read_bytes())
    os.replace(tmp, zip_path)
    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    sha_path = out_dir / (name + ".sha256")
    sha_path.write_text(f"{digest}  {name}\n", encoding="ascii", newline="\n")
    return zip_path, sha_path, digest


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default="dist", help="folder for the zip and its .sha256 (default: dist)")
    ap.add_argument("--tag", help="release tag; must match SuiteHub's version")
    ap.add_argument("--repo", default=str(Path(__file__).resolve().parent.parent), help="suite checkout (default: this one)")
    args = ap.parse_args(argv)
    zip_path, sha_path, digest = build(Path(args.repo), Path(args.out), args.tag)
    with zipfile.ZipFile(zip_path) as z:
        count = len(z.namelist())
    print(f"{zip_path} ({zip_path.stat().st_size} bytes, {count} files)")
    print(f"{sha_path}: {digest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
