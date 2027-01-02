"""Prepare the build version and assemble release announcements."""

import argparse
import hashlib
import json
from os import environ
from pathlib import Path
import re
import subprocess
import sys
import tomllib
import zipfile

VERSION = re.compile(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
ANNOUNCEMENTS = Path("docs/announcements")
SLUG = re.compile(r"[a-z0-9-]{1,64}")
DEMO_LIMIT = 2 * 1024 * 1024
ARCHIVE_LIMIT = 20 * 1024 * 1024


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def version_key(tag):
    return tuple(map(int, VERSION.fullmatch(tag).groups()))


def workspace_version():
    return tomllib.loads(Path("Cargo.toml").read_text())["workspace"]["package"]["version"]


def stamp_version(version):
    manifest = Path("Cargo.toml")
    original = manifest.read_text()
    workspace = tomllib.loads(original)["workspace"]
    current = workspace["package"]["version"]
    updated, count = re.subn(
        rf'(^\[workspace\.package\]\nversion = "){re.escape(current)}("$)',
        rf"\g<1>{version}\2", original, flags=re.MULTILINE,
    )
    if count != 1:
        raise ValueError("Could not update the workspace version in Cargo.toml.")

    members = {}
    for folder in workspace["members"]:
        package = tomllib.loads((Path(folder) / "Cargo.toml").read_text())["package"]
        if package["version"] == {"workspace": True}:
            members[package["name"]] = current

    lock = Path("Cargo.lock")
    entries = lock.read_text().split("\n[[package]]\n")
    for index in range(1, len(entries)):
        entry = tomllib.loads(entries[index])
        if "source" not in entry and entry["name"] in members:
            old = members.pop(entry["name"])
            if entry["version"] != old:
                raise ValueError(f"Regenerate Cargo.lock for {entry['name']} before releasing.")
            entries[index] = entries[index].replace(f'\nversion = "{old}"\n', f'\nversion = "{version}"\n', 1)
    if members:
        raise ValueError(f"Workspace packages missing in Cargo.lock: {', '.join(members)}.")
    manifest.write_text(updated)
    lock.write_text("\n[[package]]\n".join(entries))


def source_of(tag):
    commit = git("rev-parse", f"{tag}^{{commit}}")
    if git("show", "-s", "--format=%s", commit) == f"Release {tag} [automatic]":
        parents = git("show", "-s", "--format=%P", commit).split()
        if len(parents) != 1:
            raise ValueError(f"{tag}: an automatic release must have exactly one source commit.")
        changed = set(git("diff", "--name-only", parents[0], commit).splitlines())
        if changed - {"Cargo.toml", "Cargo.lock"}:
            raise ValueError(f"{tag}: an automatic release may only change the workspace version.")
        return parents[0]
    return commit


def skip_reservation(reason):
    print(reason, file=sys.stderr)
    if summary := environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary).open("a", encoding="utf-8") as output:
            print(reason, file=output)
    return ""


def reserve(source):
    tags = sorted(
        (tag for tag in git("tag", "--list").splitlines() if VERSION.fullmatch(tag)),
        key=version_key, reverse=True,
    )
    versions = version_key("v" + workspace_version())
    for tag in tags:
        if source_of(tag) == source:
            return tag
    if tags and subprocess.run(
        ["git", "merge-base", "--is-ancestor", source, source_of(tags[0])], check=False
    ).returncode == 0:
        return skip_reservation("A later main commit already has a release tag.")
    # A new release commit should carry the workflow files already on main.
    if git("diff", "--name-only", source, "origin/main", "--", ".github/workflows/"):
        return skip_reservation("Workflow files changed on main. Release reservation will wait for CI on the updated workflows.")
    if not tags or versions > version_key(tags[0]):
        next_tag = "v" + workspace_version()
    else:
        major, minor, patch = version_key(tags[0])
        next_tag = f"v{major}.{minor}.{patch + 1}"
    stamp_version(next_tag[1:])
    git("add", "Cargo.toml", "Cargo.lock")
    # Always make a child commit, even when main already requested a higher version.
    git("-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
        "commit", "--allow-empty", "-m", f"Release {next_tag} [automatic]")
    git("tag", next_tag)
    git("push", "origin", f"refs/tags/{next_tag}")
    return next_tag


def read_announcement(path):
    if path.parent.is_symlink() or any(file.is_symlink() for file in path.parent.rglob("*")):
        raise ValueError(f"{path.parent}: demo folders must contain no symlinks.")
    metadata = json.loads(path.read_text())
    entry = {}
    for key, max_size in (("title", 240), ("summary", 1500), ("caption", 500)):
        value = metadata.get(key)
        if not isinstance(value, str) or not value.strip() or len(value.encode()) > max_size:
            raise ValueError(f"{path}: supply {key} within {max_size} bytes.")
        entry[key] = value.strip()
    slug = path.parent.name
    if not SLUG.fullmatch(slug):
        raise ValueError(f"{path}: use a lowercase name with letters, digits and hyphens.")
    demos = [file for file in path.parent.iterdir() if file.name in {"demo.gif", "demo.png"}]
    if len(demos) != 1:
        raise ValueError(f"{path}: supply either demo.gif or demo.png.")
    demo = demos[0]
    signatures = (b"GIF87a", b"GIF89a") if demo.suffix == ".gif" else (b"\x89PNG\r\n\x1a\n",)
    with demo.open("rb") as image:
        header = image.read(8)
    if demo.stat().st_size > DEMO_LIMIT or not header.startswith(signatures):
        raise ValueError(f"{demo}: demos must be valid images up to 2 MiB.")
    entry["demo"] = slug + demo.suffix
    files = sorted(file for file in path.parent.rglob("*") if file.is_file())
    if sum(file.stat().st_size for file in files) > ARCHIVE_LIMIT:
        raise ValueError(f"{path.parent}: demo folders must stay within 20 MiB.")
    return entry, demo, files


def assemble(output, previous, notes):
    # A release can carry several feature announcements from the changes since the last release.
    paths = sorted(ANNOUNCEMENTS.glob("*/announcement.json"))
    if previous:
        changed = set(git("diff", "--name-only", "--diff-filter=AM", previous, "HEAD", "--", str(ANNOUNCEMENTS)).splitlines())
        paths = [path for path in paths if path.as_posix() in changed]
    if len(paths) > 20:
        raise ValueError("A release can contain up to 20 feature announcements.")
    entries = []
    with (output / "SHA256SUMS.txt").open("a") as checksums:
        for path in paths:
            entry, demo, files = read_announcement(path)
            image = output / entry["demo"]
            archive = image.with_suffix(".zip")
            image.write_bytes(demo.read_bytes())
            with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as package:
                for file in files:
                    package.write(file, file.relative_to(path.parent.parent))
            for file in (image, archive):
                checksums.write(f"{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}\n")
            entries.append(entry)
    manifest = output / "latest.json"
    data = json.loads(manifest.read_text())
    data["notes"] = notes.read_text()
    if entries:
        data["announcements"] = entries
        links = ["## Feature demos", ""]
        for entry in entries:
            image = entry["demo"]
            archive = Path(image).with_suffix(".zip")
            base = f"https://github.com/{environ['GITHUB_REPOSITORY']}/releases/download/{environ['TAG']}"
            # Keep GitHub release notes and the in-app plain-text highlights based on the same notes.
            links.append(f"- [{image}]({base}/{image}) · [Demo ZIP]({base}/{archive})")
        notes.write_text(data["notes"].rstrip() + "\n\n" + "\n".join(links) + "\n")
    manifest.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("version")
    commands.add_parser("validate")
    commands.add_parser("source").add_argument("tag")
    commands.add_parser("reserve").add_argument("source")
    assembly = commands.add_parser("assemble")
    assembly.add_argument("output", type=Path)
    assembly.add_argument("--previous", default="")
    assembly.add_argument("--notes", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "version":
        print(workspace_version())
    elif args.command == "source":
        print(source_of(args.tag))
    elif args.command == "reserve":
        print(reserve(args.source))
    elif args.command == "validate":
        if ANNOUNCEMENTS.exists():
            for folder in sorted(ANNOUNCEMENTS.iterdir()):
                if folder.is_dir():
                    read_announcement(folder / "announcement.json")
    else:
        assemble(args.output, args.previous, args.notes)


if __name__ == "__main__":
    main()
