#!/usr/bin/env python3
"""Static security and policy checks for Toolbelt pull requests.

Scans the shipped package (the ``package/`` tree) for things that must never reach a
user's browser through a new app or a third-party pull request:

* forbidden attribution (no AI/co-author credit),
* secrets (private keys, tokens, passwords),
* remote or dynamically built code (eval, Function, remote importScripts, ...),
* tampering with the extension manifest (key, CSP, permissions, externally_connectable),
* known data-exfiltration sinks (paste bins, chat webhooks, tunnels, request catchers),
* unexpected files (executables, libraries, npm manifests, minified blobs).

It prints every finding and exits non-zero when any ERROR is found. WARN findings are
printed for a human reviewer but do not fail the run.

With ``--base <commit>`` it also looks at which files the change touches: files that only
the maintainer may change (CI, release tooling, the local bridge, the core) block a pull
request from anyone who is not the repository's owner, member or collaborator.

Pure standard library, Python 3.8+. Run it from anywhere:

    python dev/security_check.py                      # scan this checkout
    python dev/security_check.py --base origin/main   # also check the files your branch changes

In CI it runs from the trusted base branch against the pull request's files:

    python trusted/dev/security_check.py --root review --base <sha> --author-association NONE
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

# ---------------------------------------------------------------------------- layout

ROOT = Path(__file__).resolve().parent.parent
PACKAGE = ROOT / "package"
EXTENSION = PACKAGE / "extension"
MANIFEST = EXTENSION / "manifest.json"

# ------------------------------------------------------------------------- baselines

# The extension key fixes the extension ID. Changing it creates a different extension and
# breaks every install, the bridge and updates. It must never change.
EXPECTED_KEY = (
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuTcIN2wL9kjyQMGgR8xbCScvandkLJryAS7"
    "9xBawCygogEo9HGsioWC3JGzx4+qha4u2E7TitTHTZdNfNGCpArfmYkN/KGGgEbXbVbn17eweJHZI7W"
    "STx5PfcUrCwdztbcBMebXHA/+U8bVvTYszu2uxcDIcs1qf2E2ekrdlGX81uwZL+aDiH8Cd5zTzij3hd"
    "+/kmqs/ZZuUi5zcV/qM30PT5FGIUUTr36FSfqY2s849eJmqehdzlHR9pApTOoUardQCduR1OPpp7b9w"
    "hcqqReWJ6+xJ+1jc0RWGut8FWh5Kfe36PoxwLEstyVb3gpyCLUeSWa+D7a1ACfJg8ZlQGwIDAQAB"
)

# Permissions the project already relies on. A permission outside this set is not blocked,
# but it is flagged so a maintainer looks at it on purpose.
KNOWN_PERMISSIONS = {
    "nativeMessaging", "storage", "alarms", "activeTab", "webRequest", "sidePanel",
    "contextMenus", "scripting", "notifications", "cookies",
}

# Permissions dangerous enough that a new one blocks the run until a maintainer clears it.
DANGEROUS_PERMISSIONS = {
    "debugger", "proxy", "management", "privacy", "contentSettings", "content_settings",
    "vpnProvider", "certificateProvider", "desktopCapture", "experimental",
}

HOST_PERMISSIONS_OK = {"http://*/*", "https://*/*"}

# Hosts that appear in code as documentation links or JSON-LD type URLs, not as network
# targets. They are not reported in the external-host list.
HOST_REPORT_IGNORE = {
    "schema.org", "www.schema.org", "www.w3.org", "w3.org",
    "developer.mozilla.org", "developers.google.com", "mozilla.org",
}

# ------------------------------------------------------------------------ file sets

TEXT_EXT = {
    ".js", ".mjs", ".cjs", ".json", ".html", ".htm", ".css", ".md", ".txt",
    ".py", ".ps1", ".cmd", ".svg", ".map", ".yml", ".yaml",
}
CODE_EXT = {".js", ".mjs", ".cjs", ".html", ".htm"}
ALLOWED_BINARY_EXT = {
    ".png", ".ico", ".jpg", ".jpeg", ".gif", ".webp", ".woff", ".woff2", ".ttf", ".otf",
}
UNEXPECTED_BINARY_EXT = {
    ".exe", ".dll", ".so", ".dylib", ".wasm", ".bin", ".jar", ".zip", ".7z", ".gz",
    ".tar", ".tgz", ".node", ".pyc", ".pyo", ".class", ".msi", ".dmg", ".apk", ".crx",
}
NPM_FILES = {"package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"}

# ------------------------------------------------------------------------- patterns

ATTRIBUTION = re.compile(r"claude|anthropic|co-authored-by", re.IGNORECASE)

SECRET_ERROR = [
    (re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----"), "private key block"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}"), "GitHub token"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "AWS access key id"),
    (re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}"), "Slack token"),
    (re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b"), "Google API key"),
    (re.compile(r"\bsk-[A-Za-z0-9]{32,}"), "generic secret key (sk-...)"),
]
SECRET_WARN = re.compile(
    r"(?i)(password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret)"
    r"\s*[:=]\s*[\"'][^\"']{8,}[\"']"
)
# Values that look secret-like but are intentional public constants shipped to everyone.
SECRET_WHITELIST = {
    "df5d33be9b33faedaf8eb8be70b07544b0369c9a1c077fb5e607707fa74dcfd5",  # updater PUBLIC_KEY
}

DYNAMIC_ERROR = [
    (re.compile(r"(?<![\w.])eval\s*\("), "eval()"),
    (re.compile(r"new\s+Function\s*\("), "new Function()"),
    (re.compile(r"(?<![\w.])Function\s*\(\s*[\"'`]"), "Function() from a string"),
    (re.compile(r"set(?:Timeout|Interval)\s*\(\s*[\"'`]"), "setTimeout/setInterval with a string of code"),
    (re.compile(r"document\.write(?:ln)?\s*\("), "document.write()"),
    (re.compile(r"(?:importScripts|import)\s*\(\s*[\"'`]?\s*https?:", re.IGNORECASE), "loading code from a URL"),
    (re.compile(r"[\"'`]text/javascript[\"'`]\s*\)\s*\.\s*then"), "fetched code turned into script"),
]

HTML_SINK = re.compile(r"\.(?:inner|outer)HTML\s*=|insertAdjacentHTML\s*\(")
STATIC_STRING = re.compile(r"\.(?:inner|outer)HTML\s*=\s*[\"'`]")

URL_HOST = re.compile(r"https?://([a-zA-Z0-9\-]+(?:\.[a-zA-Z0-9\-]+)+)")
COOKIE = re.compile(r"document\.cookie|chrome\.cookies\b")
STORAGE_HUB = re.compile(r"[\"'`]hub/")

# Known sinks that collect or relay data. A request to any of these is treated as
# exfiltration and blocks the run.
BAD_SINKS = [
    "pastebin.com", "hastebin.com", "ghostbin", "paste.ee", "dpaste", "ix.io", "0x0.st",
    "termbin.com", "transfer.sh", "file.io", "anonfiles", "glot.io",
    "webhook.site", "requestbin", "pipedream.net", "beeceptor.com", "mockbin",
    "requestcatcher.com", "hookb.in", "en0js.com",
    "discord.com/api/webhooks", "discordapp.com/api/webhooks", "canary.discord.com/api/webhooks",
    "api.telegram.org", "hooks.slack.com",
    "ngrok.io", "ngrok-free.app", "trycloudflare.com", "serveo.net", "localtunnel",
    "burpcollaborator", "oast.live", "oast.pro", "oast.fun", "interact.sh",
    "dnslog.cn", "requestbin.net",
]

# --------------------------------------------------------------------------- engine

findings = []  # (severity, relpath, lineno, message)


def add(severity, path, lineno, message):
    rel = str(path.relative_to(ROOT)).replace("\\", "/") if isinstance(path, Path) else path
    findings.append((severity, rel, lineno, message))


# Directories that never ship from source (binaries, caches, per-machine state). They are
# git-ignored, so they only appear in a local checkout; skip them when walking the tree.
SKIP_DIRS = {"tools", "__pycache__", ".update", "diagnostics", "out", "node_modules", ".git"}


def iter_files(base):
    """Prefer the git-tracked file list (exactly what a pull request ships). Fall back to a
    filesystem walk that skips the git-ignored directories above."""
    try:
        out = subprocess.run(
            ["git", "-C", str(ROOT), "ls-files", "-z", "--", str(base.relative_to(ROOT))],
            capture_output=True, text=True, check=True,
        ).stdout
        rels = [r for r in out.split("\0") if r]
        if rels:
            for rel in sorted(rels):
                p = ROOT / rel
                if p.is_file():
                    yield p
            return
    except (OSError, subprocess.CalledProcessError, ValueError):
        pass
    for p in sorted(base.rglob("*")):
        if p.is_dir() or SKIP_DIRS.intersection(p.parts):
            continue
        yield p


def check_files():
    for path in iter_files(PACKAGE):
        name = path.name
        ext = path.suffix.lower()

        if name in NPM_FILES:
            add("ERROR", path, 0, "npm manifest/lockfile: Toolbelt has no build step and no dependencies.")
            continue
        if ext in UNEXPECTED_BINARY_EXT:
            add("ERROR", path, 0, f"unexpected binary file ({ext}): no executables or libraries in the package.")
            continue
        if ext in ALLOWED_BINARY_EXT:
            continue
        if ext not in TEXT_EXT:
            add("WARN", path, 0, f"file with an unrecognized extension ({ext or 'none'}); confirm it belongs here.")
            continue

        try:
            text = path.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            add("ERROR", path, 0, "not valid UTF-8 text.")
            continue

        if name.endswith(".min.js"):
            add("WARN", path, 0, "minified JavaScript: ship readable source, not a pre-built blob.")

        scan_text(path, text, ext)


def scan_text(path, text, ext):
    is_code = ext in CODE_EXT
    in_extension = EXTENSION in path.parents or path == MANIFEST
    in_app = (EXTENSION / "apps") in path.parents
    hosts_seen = set()

    # Whole-file secret blocks (may span lines).
    for rx, label in SECRET_ERROR:
        if rx.search(text):
            m = rx.search(text)
            line = text[: m.start()].count("\n") + 1
            add("ERROR", path, line, f"possible secret: {label}.")

    for lineno, line in enumerate(text.splitlines(), 1):
        if ATTRIBUTION.search(line):
            add("ERROR", path, lineno, "forbidden attribution (AI or co-author credit); keep it out of the package.")

        m = SECRET_WARN.search(line)
        if m and not any(w in line for w in SECRET_WHITELIST):
            add("WARN", path, lineno, "looks like an inline credential; use a placeholder or an env var.")

        low = line.lower()
        for sink in BAD_SINKS:
            if sink in low:
                add("ERROR", path, lineno, f"request to a known exfiltration sink ({sink}).")

        if is_code:
            for rx, label in DYNAMIC_ERROR:
                if rx.search(line):
                    add("ERROR", path, lineno, f"remote or dynamically built code: {label}.")

            if HTML_SINK.search(line):
                dynamic = ("${" in line) or ("+" in line) or not STATIC_STRING.search(line)
                if dynamic:
                    add("WARN", path, lineno,
                        "HTML sink (innerHTML/insertAdjacentHTML) with non-literal content; "
                        "use textContent/createElement for site or user data.")

            if COOKIE.search(line):
                add("WARN", path, lineno, "reads cookies; confirm nothing leaves the user's machine.")

            if in_app and STORAGE_HUB.search(line):
                add("WARN", path, lineno, "touches a 'hub/' storage key; apps keep to their own '<id>/' prefix.")

            if in_app:
                for host in URL_HOST.findall(line):
                    host = host.lower().rstrip(".")
                    if host in HOST_REPORT_IGNORE or host in hosts_seen:
                        continue
                    hosts_seen.add(host)
                    add("WARN", path, lineno, f"external host referenced: {host} (confirm it is expected).")


def check_manifest():
    if not MANIFEST.exists():
        add("ERROR", MANIFEST, 0, "manifest.json is missing.")
        return
    try:
        data = json.loads(MANIFEST.read_text("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        add("ERROR", MANIFEST, 0, f"manifest.json does not parse: {e}.")
        return

    if data.get("manifest_version") != 3:
        add("ERROR", MANIFEST, 0, "manifest_version must be 3.")

    if data.get("key") != EXPECTED_KEY:
        add("ERROR", MANIFEST, 0, "the extension key changed; it must stay fixed or every install breaks.")

    if "externally_connectable" in data:
        add("ERROR", MANIFEST, 0, "externally_connectable is not allowed (lets outside pages message the extension).")

    csp = data.get("content_security_policy", {})
    pages = csp.get("extension_pages", "") if isinstance(csp, dict) else str(csp)
    for bad in ("unsafe-eval", "unsafe-inline", "wasm-unsafe-eval"):
        if bad in pages:
            add("ERROR", MANIFEST, 0, f"content security policy weakened with '{bad}'.")
    script_src = ""
    for part in pages.split(";"):
        if part.strip().startswith("script-src"):
            script_src = part
    if re.search(r"https?://", script_src):
        add("ERROR", MANIFEST, 0, "content security policy allows a remote script source.")

    for perm in data.get("permissions", []):
        if perm in DANGEROUS_PERMISSIONS:
            add("ERROR", MANIFEST, 0, f"dangerous permission added: {perm}.")
        elif perm not in KNOWN_PERMISSIONS:
            add("WARN", MANIFEST, 0, f"new permission '{perm}'; a maintainer must confirm it is needed.")

    for host in data.get("host_permissions", []):
        if host not in HOST_PERMISSIONS_OK:
            add("WARN", MANIFEST, 0, f"host permission '{host}' is outside the usual http/https scope.")


# ------------------------------------------------------------- what a change touches

TRUSTED_ASSOCIATIONS = {"OWNER", "MEMBER", "COLLABORATOR"}

# Only the maintainer changes these: they run with more power than an app (CI, release
# signing, the native bridge that runs Python on the user's PC, the hub core).
MAINTAINER_ONLY = (
    ".github/", "dev/", "package/host/", "package/extension/core/",
    ".gitleaks.toml", ".gitattributes", ".gitignore",
    "package/INSTALL.cmd", "package/UNINSTALL.cmd",
)
# Exceptions inside the paths above that a new app legitimately changes.
APP_MAY_CHANGE = {"package/extension/core/apps.js"}
# Allowed, but always worth a careful look.
REVIEW_CAREFULLY = ("package/extension/manifest.json", "package/extension/_locales/")


def changed_files(base):
    out = subprocess.run(
        ["git", "-C", str(ROOT), "diff", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv",
         f"{base}...HEAD"],
        capture_output=True, text=True,
    )
    if out.returncode != 0:
        add("ERROR", "(git)", 0, f"could not list the changed files against {base}: {out.stderr.strip()[:200]}")
        return []
    return [line.strip() for line in out.stdout.splitlines() if line.strip()]


def check_changes(base, association):
    trusted = association.upper() in TRUSTED_ASSOCIATIONS
    apps_touched = set()
    for rel in changed_files(base):
        if rel in APP_MAY_CHANGE:
            continue
        if rel.startswith(MAINTAINER_ONLY):
            if trusted:
                add("WARN", rel, 0, "maintainer-only path changed (allowed for you; review it with care).")
            else:
                add("ERROR", rel, 0, "only the maintainer can change this file; leave it out of your pull request.")
            continue
        if rel.startswith(REVIEW_CAREFULLY):
            add("WARN", rel, 0, "manifest or Chrome-facing strings changed; a maintainer must review this.")
            continue
        m = re.match(r"package/extension/apps/([a-z0-9-]+)/", rel)
        if m:
            apps_touched.add(m.group(1))
    if len(apps_touched) > 1:
        add("WARN", "package/extension/apps/", 0,
            f"this change touches several apps ({', '.join(sorted(apps_touched))}); one app per pull request is easier to review.")


def main():
    global ROOT, PACKAGE, EXTENSION, MANIFEST
    parser = argparse.ArgumentParser(description="Toolbelt security and policy checks.")
    parser.add_argument("--root", default=str(ROOT), help="checkout to scan (default: this repository)")
    parser.add_argument("--base", default="", help="commit or branch the change is compared with (enables path rules)")
    parser.add_argument("--author-association", default="OWNER",
                        help="GitHub author association of the pull request (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE...)")
    args = parser.parse_args()

    ROOT = Path(args.root).resolve()
    PACKAGE = ROOT / "package"
    EXTENSION = PACKAGE / "extension"
    MANIFEST = EXTENSION / "manifest.json"
    if not PACKAGE.is_dir():
        print(f"security_check: {PACKAGE} not found", file=sys.stderr)
        return 2

    check_files()
    check_manifest()
    if args.base:
        check_changes(args.base, args.author_association)

    errors = [f for f in findings if f[0] == "ERROR"]
    warns = [f for f in findings if f[0] == "WARN"]

    for severity, rel, lineno, message in sorted(findings, key=lambda f: (f[0] != "ERROR", f[1], f[2])):
        where = f"{rel}:{lineno}" if lineno else rel
        print(f"{severity:5} {where}  {message}")

    print()
    print(f"security_check: {len(errors)} error(s), {len(warns)} warning(s)")
    if errors:
        print("Security check failed. Fix every ERROR above, then run it again.")
        return 1
    print("Security check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
