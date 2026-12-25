"""Publish a new Toolbelt version. Everyone who has Toolbelt installed receives it on their own at the next update check (every 3 hours by default).

Usage (from the dev folder):
  python publish.py key                       create the signing key (once, on this computer)
  python publish.py build --notes "text"      only build the files into dev/out/<version>/
  python publish.py release --notes "text"    build and create the GitHub Release (needs gh logged in)
  python publish.py release --beta --notes "text"
                                              same, as a pre-release: only users with "Test versions (beta)" get it
  python publish.py promote 6.6.0             turn a tested pre-release into the latest Release for everyone
  python publish.py build --local             catalog with a file:/// URL, to test updates offline

Every build and release also makes Toolbelt-Setup.zip, the full installer with the tools in package/tools,
for new users. Its name never changes, so this link always gives the latest version:
  https://github.com/<owner>/<repo>/releases/latest/download/Toolbelt-Setup.zip
Without package/tools the script stops. Only build --local skips the installer.

Before publishing, bump "version" in package/extension/manifest.json. It must be higher than the previous one.
"""

import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import zipfile

DEV = Path(__file__).resolve().parent
PACKAGE = DEV.parent / "package"
OUT = DEV / "out"
KEY_FILE = Path(os.environ.get("TOOLBELT_SIGNING_KEY") or Path.home() / ".toolbelt" / "signing-key.txt")
PLACEHOLDER = "PUT_PUBLIC_KEY_HERE"
# Fixed name: https://github.com/<repo>/releases/latest/download/Toolbelt-Setup.zip always points at the newest one.
SETUP_NAME = "Toolbelt-Setup.zip"
TOOLS = PACKAGE / "tools"
TOOL_FILES = ("python/python.exe", "python/python-version.txt", "yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe", "deno.exe")


def load_updater():
    spec = importlib.util.spec_from_file_location("updater", PACKAGE / "host" / "updater.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


U = load_updater()


def die(text):
    print("\n  " + text + "\n", file=sys.stderr)
    raise SystemExit(1)


def read_key():
    if not KEY_FILE.is_file():
        die(f"Signing key not found at {KEY_FILE}. Run: python publish.py key")
    seed = bytes.fromhex(KEY_FILE.read_text(encoding="ascii").strip())
    if U.public_key(seed).hex() != U.PUBLIC_KEY:
        die("This computer's key is not the one in package/host/updater.py (PUBLIC_KEY). "
            "Installed copies of Toolbelt only accept versions signed with that key.")
    return seed


def cmd_key(_):
    if KEY_FILE.is_file():
        seed = bytes.fromhex(KEY_FILE.read_text(encoding="ascii").strip())
        print(f"  The key already exists: {KEY_FILE}")
    else:
        KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
        seed = os.urandom(32)
        KEY_FILE.write_text(seed.hex(), encoding="ascii")
        print(f"  Key created: {KEY_FILE}")
    public = U.public_key(seed).hex()
    path = PACKAGE / "host" / "updater.py"
    text = path.read_text(encoding="utf-8")
    if PLACEHOLDER in text:
        path.write_text(text.replace(PLACEHOLDER, public), encoding="utf-8", newline="\n")
        print("  Public key written to package/host/updater.py.")
    elif public not in text:
        print("  Warning: package/host/updater.py has a different public key. This key cannot publish.")
    print(f"  Public key: {public}")
    print("  Keep a copy of the private key off this computer (USB drive, password manager).")
    print("  Without it no new version can be published: everyone would have to reinstall with INSTALL.cmd.")


def repository():
    m = re.match(r"^https://github\.com/([\w.-]+/[\w.-]+)/releases/", U.CATALOG)
    if not m:
        die("CATALOG in package/host/updater.py is not a GitHub Release URL.")
    return m.group(1)


def package_files():
    files = [p for p in (PACKAGE / "extension").rglob("*") if p.is_file() and p.name not in {"Thumbs.db", "desktop.ini", ".DS_Store"}]
    host = PACKAGE / "host"
    files += [p for p in host.iterdir() if p.is_file() and p.suffix in {".py", ".ps1", ".html", ".ico"}]
    files += list((host / "guide").glob("*.png"))
    files += [PACKAGE / n for n in ("INSTALL.cmd", "UNINSTALL.cmd", "README.md") if (PACKAGE / n).is_file()]
    names = sorted({p.relative_to(PACKAGE).as_posix() for p in files})
    outside = [n for n in names if not U.ALLOWED.match(n)]
    if outside:
        die("These files would not be installed by the updater (see ALLOWED in updater.py): " + ", ".join(outside))
    return names


def check_js():
    node = shutil.which("node")
    if not node:
        print("  (node not found: skipped the .js syntax check)")
        return
    errors = []
    for p in sorted((PACKAGE / "extension").rglob("*.js")):
        r = subprocess.run([node, "--check", str(p)], capture_output=True, text=True)
        if r.returncode:
            errors.append(p.relative_to(PACKAGE).as_posix() + "\n" + r.stderr.strip()[:600])
    if errors:
        die("Syntax error:\n\n" + "\n\n".join(errors))


def make_zip(names, target, root=PACKAGE):
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for n in names:
            z.write(root / n, n)


def manifest_version():
    return json.loads((PACKAGE / "extension" / "manifest.json").read_text(encoding="utf-8-sig"))["version"]


def cmd_build(args):
    version = manifest_version()
    if not U.VERSION.match(version):
        die(f"Invalid version in manifest.json: {version}")
    if not args.local:
        check_tools()
    seed = read_key()
    check_js()
    names = package_files()
    folder = OUT / version
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    zip_name = f"toolbelt-{version}.zip"
    make_zip(names, folder / zip_name)
    data = (folder / zip_name).read_bytes()
    url = (folder / zip_name).resolve().as_uri() if args.local else f"https://github.com/{repository()}/releases/download/v{version}/{zip_name}"
    content = json.dumps({"format": 1, "product": U.PRODUCT, "version": version, "notes": args.notes or "",
                          "published": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                          "package": {"url": url, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}},
                         ensure_ascii=False, separators=(",", ":"))
    signature = U.sign(seed, content.encode("utf-8"))
    if not U.verify(bytes.fromhex(U.PUBLIC_KEY), content.encode("utf-8"), signature):
        die("The generated signature does not verify. Nothing was published.")
    envelope = {"format": 1, "content": content, "signature": base64.b64encode(signature).decode("ascii")}
    (folder / "catalog.json").write_text(json.dumps(envelope, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"  Version {version}: {len(names)} files, {len(data) // 1024} KB")
    print(f"  {folder / zip_name}")
    print(f"  {folder / 'catalog.json'}")
    if not args.local:
        setup = build_setup(folder)
        print(f"  {setup}  ({setup.stat().st_size // (1024 * 1024)} MB)")
    return version, folder


def check_tools():
    missing = [n for n in TOOL_FILES if not (TOOLS / n).is_file()]
    if missing:
        die(f"The full installer needs the tools in {TOOLS}, and these are missing: {', '.join(missing)}.\n"
            "  Copy the tools folder (portable Python, yt-dlp, FFmpeg, Deno) from an installed Toolbelt\n"
            "  (%LOCALAPPDATA%\\Programs\\Toolbelt\\tools) into package/tools, or use build --local to test updates only.")


def build_setup(folder):
    """The full installer for new users: the whole package with the tools, under the fixed name Toolbelt-Setup.zip."""
    check_tools()
    setup = Path(folder) / SETUP_NAME
    skip = re.compile(r"^(?:cookies\.txt|download-folder\.txt|install\.log|install\.json|update-test\.json|diagnostics/.*|\.update/.*"
                      r"|host/start\.cmd|host/[^/]+\.json|tools/yt-dlp\.verified|.*__pycache__/.*|.*(?:Thumbs\.db|desktop\.ini|\.DS_Store))$")
    everything = sorted(p.relative_to(PACKAGE).as_posix() for p in PACKAGE.rglob("*") if p.is_file())
    make_zip([n for n in everything if not skip.match(n)], setup, PACKAGE)
    return setup


def cmd_release(args):
    gh = shutil.which("gh")
    if not gh:
        die("Install the GitHub CLI (gh) and sign in with: gh auth login")
    repo = repository()
    if subprocess.run([gh, "release", "view", "v" + manifest_version(), "--repo", repo], capture_output=True).returncode == 0:
        die(f"Version {manifest_version()} is already published. Bump \"version\" in manifest.json.")
    version, folder = cmd_build(args)
    assets = [str(folder / f"toolbelt-{version}.zip"), str(folder / "catalog.json"), str(folder / SETUP_NAME)]
    # A pre-release never becomes "latest": stable users and the Toolbelt-Setup.zip link keep the previous version.
    command = [gh, "release", "create", "v" + version, *assets, "--repo", repo, "--title", f"Toolbelt {version}" + (" (beta)" if args.beta else ""),
               "--notes", args.notes or f"Toolbelt {version}", *(["--prerelease", "--latest=false"] if args.beta else ["--latest"])]
    if args.target:
        command += ["--target", args.target]
    if subprocess.run(command).returncode:
        die("gh could not create the Release. See the message above.")
    print(f"\n  Published: https://github.com/{repo}/releases/tag/v{version}")
    if args.beta:
        print("  Pre-release: only users with Manage > Updates > Test versions (beta) receive it.")
        print(f"  When it works well: python publish.py promote {version}")
        return
    print(f"  Installer for new users: https://github.com/{repo}/releases/latest/download/{SETUP_NAME}")
    print("  Everyone with Toolbelt receives it at the next update check (every 3 hours by default), or right away via Manage > Check for updates now.")


def cmd_promote(args):
    gh = shutil.which("gh")
    if not gh:
        die("Install the GitHub CLI (gh) and sign in with: gh auth login")
    repo, tag = repository(), "v" + args.version.removeprefix("v")
    if subprocess.run([gh, "release", "view", tag, "--repo", repo], capture_output=True).returncode:
        die(f"There is no Release {tag}.")
    title = f"Toolbelt {tag[1:]}"
    if subprocess.run([gh, "release", "edit", tag, "--repo", repo, "--prerelease=false", "--latest", "--title", title]).returncode:
        die("gh could not change the Release. See the message above.")
    print(f"\n  {title} is now the latest Release: everyone receives it at the next update check.")


def main():
    if not sys.stdout.isatty():
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="Publish Toolbelt versions.")
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("key", help="create the signing key")
    for name in ("build", "release"):
        s = sub.add_parser(name)
        s.add_argument("--notes", default="", help="what changed, in one or two sentences (shown inside Toolbelt)")
        s.add_argument("--full", action="store_true",
                       help=f"no longer needed: {SETUP_NAME}, the full installer with the tools, is now always built (kept so old commands still work)")
        if name == "build":
            s.add_argument("--local", action="store_true", help="catalog with a file:/// URL for local testing")
        else:
            s.add_argument("--target", default="", help="branch or commit for the release tag (default: the default branch)")
            s.add_argument("--beta", action="store_true", help="publish as a pre-release, only for users of the beta channel")
    s = sub.add_parser("promote", help="make a tested pre-release the latest Release")
    s.add_argument("version", help="the version to promote, for example 6.6.0")
    args = p.parse_args()
    if args.command == "release":
        args.local = False
    {"key": cmd_key, "build": cmd_build, "release": cmd_release, "promote": cmd_promote}[args.command](args)


if __name__ == "__main__":
    main()
