#!/usr/bin/env python3
# SPDX-License-Identifier: CC0-1.0
"""Builds the ethereum/ERCs filing package under ercs-pr-package/ from the repository sources,
and refreshes the repository's own assets/erc-8568/contracts and clients copies.

  python3 scripts/make-filing-package.py                 # ERC-8568 (the assigned number; the sources carry it)
  python3 scripts/make-filing-package.py --number N      # package under another number, e.g. for a dry run
  python3 scripts/make-filing-package.py --discussions-to <url>
"""
import argparse
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_NUMBER = 8568  # the number the sources are written under

CONTRACT_FILES = [
    "SEFTypes.sol", "SEFErrors.sol", "SEFMeasureRegistry.sol", "SwarmEntropyRegistry.sol",
    "interfaces/ISEFMeasureRegistry.sol", "interfaces/ISwarmEntropyRegistry.sol",
    "upstream/erc8447/ISwarmRegistry.sol", "upstream/erc8447/SAITypes.sol",
]
CLIENT_FILES = ["python/sef_recompute.py", "ts/sef-recompute.ts"]
ASSET_DIRS = ["schemas", "examples", "vectors"]


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)


def rename_text(text, number, discussions_to):
    if number != SOURCE_NUMBER:
        text = re.sub(r"^eip: %d$" % SOURCE_NUMBER, f"eip: {number}", text, flags=re.M)
        text = text.replace(f"../assets/eip-{SOURCE_NUMBER}/", f"../assets/eip-{number}/")
    if discussions_to:
        text = re.sub(r"^discussions-to: .*$", f"discussions-to: {discussions_to}", text, flags=re.M)
    return text


def check_ascii_only_non_cjk(path):
    with open(path, "rb") as f:
        data = f.read()
    try:
        s = data.decode("utf-8")
    except UnicodeDecodeError:
        return True  # binary
    for ch in s:
        if "\u4e00" <= ch <= "\u9fff" or "\u3400" <= ch <= "\u4dbf" or "\u3000" <= ch <= "\u303f" or "\uff00" <= ch <= "\uffef":
            return False
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--number", type=int, default=SOURCE_NUMBER)
    ap.add_argument("--discussions-to", default=None)
    args = ap.parse_args()
    n = args.number
    src_assets = os.path.join(ROOT, "assets", f"erc-{SOURCE_NUMBER}")
    # 1. refresh the repository's own asset copies of contracts and clients
    for rel in CONTRACT_FILES:
        copy(os.path.join(ROOT, "contracts", rel), os.path.join(src_assets, "contracts", rel))
    for rel in CLIENT_FILES:
        copy(os.path.join(ROOT, "clients", rel), os.path.join(src_assets, "clients", rel))
    # 2. build the filing package
    out = os.path.join(ROOT, "ercs-pr-package")
    if os.path.isdir(out):
        shutil.rmtree(out)
    with open(os.path.join(ROOT, "ERCS", f"erc-{SOURCE_NUMBER}.md"), "r", encoding="utf-8") as f:
        erc = rename_text(f.read(), n, args.discussions_to)
    erc_path = os.path.join(out, "ERCS", f"erc-{n}.md")
    os.makedirs(os.path.dirname(erc_path), exist_ok=True)
    with open(erc_path, "w", encoding="utf-8") as f:
        f.write(erc)
    count = 1
    for dirpath, _, files in os.walk(src_assets):
        rel_dir = os.path.relpath(dirpath, src_assets)
        for fn in sorted(files):
            rel = os.path.normpath(os.path.join(rel_dir, fn))
            top = rel.split(os.sep)[0]
            if top not in ("contracts", "clients", *ASSET_DIRS):
                continue
            dst = os.path.join(out, "assets", f"erc-{n}", rel)
            copy(os.path.join(dirpath, fn), dst)
            count += 1
    # 3. checks: no CJK characters anywhere in the package, every asset link in the ERC resolves
    bad = []
    for dirpath, _, files in os.walk(out):
        for fn in files:
            p = os.path.join(dirpath, fn)
            if not check_ascii_only_non_cjk(p):
                bad.append(os.path.relpath(p, ROOT))
    missing = []
    for m in re.finditer(r"\]\((\.\./assets/eip-%d/[^)]+)\)" % n, erc):
        link = m.group(1).replace(f"../assets/eip-{n}/", "")
        if not os.path.exists(os.path.join(out, "assets", f"erc-{n}", link)):
            missing.append(link)
    print(f"filing package: {count} files under {os.path.relpath(out, ROOT)} (number {n})")
    if bad:
        print("FILES WITH CJK CHARACTERS:", *bad, sep="\n  ")
    if missing:
        print("BROKEN ASSET LINKS:", *missing, sep="\n  ")
    return 1 if (bad or missing) else 0


if __name__ == "__main__":
    sys.exit(main())
