"""Toolbelt automatic updates, called by the local bridge (bridge.py, operation "hub.update").

1. Downloads the catalog of the latest published version (catalog.json, attached to the latest GitHub Release).
2. Verifies the catalog's Ed25519 signature against PUBLIC_KEY below. Without the publisher's private key,
   nobody can produce an accepted catalog, not even with access to the GitHub account.
3. If the version is newer, downloads the .zip package and checks the SHA-256 listed in the signed catalog.
4. Swaps the extension and bridge files. manifest.json goes last; the extension notices the new version
   and reloads itself when no app is busy. If anything fails midway, the previous version is restored.

yt-dlp, FFmpeg, Python, cookies.txt and download-folder.txt are never touched.
"""

import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import time
import urllib.request
import zipfile

HOST = Path(__file__).resolve().parent
ROOT = HOST.parent
WORK = ROOT / ".update"
PRODUCT = "toolbelt"
# Catalog of the repository's latest Release. To move to another repository, publish a version with the new URL.
CATALOG = "https://github.com/HerbertJulio/toolbelt/releases/latest/download/catalog.json"
# Beta channel: newest published Release, pre-releases included (GitHub API, no sign-in). Same signature rules.
RELEASES = "https://api.github.com/repos/{}/releases?per_page=20"
LIST_LIMIT = 2 * 1024 * 1024
# Publisher's public key. The private key stays only on the publisher's computer (see dev/publish.py).
PUBLIC_KEY = "df5d33be9b33faedaf8eb8be70b07544b0369c9a1c077fb5e607707fa74dcfd5"
# Offline testing: update-test.json in the install folder, containing {"catalog": "file:///C:/.../catalog.json"}.
# The signature is still required.
TEST_OVERRIDE = ROOT / "update-test.json"
INTERVAL = (2 * 3600 + 45 * 60) * 1000  # between two automatic checks, in milliseconds
CATALOG_LIMIT = 256 * 1024
PACKAGE_LIMIT = 80 * 1024 * 1024
EXTRACTED_LIMIT = 200 * 1024 * 1024
# Only these package paths are installed. Tools, settings and the bridge registration are left alone.
ALLOWED = re.compile(r"^(?:extension/[^:]+|host/[\w.-]+\.(?:py|ps1|html|ico)|host/guide/[\w.-]+\.png|INSTALL\.cmd|UNINSTALL\.cmd|README\.md)$")
VERSION = re.compile(r"^\d{1,4}(?:\.\d{1,5}){1,3}$")


class UpdateError(Exception):
    pass


def extension_dir():
    """Folder Chrome loads the extension from. install.json (written by the installer) can name it; default: "extension"."""
    try:
        name = json.loads((ROOT / "install.json").read_text(encoding="utf-8-sig")).get("extensionDir")
    except (OSError, ValueError, AttributeError):
        name = None
    if isinstance(name, str) and name and "/" not in name and "\\" not in name and name not in (".", ".."):
        return ROOT / name
    return ROOT / "extension"


# ---------- Ed25519 (RFC 8032, section 6) in pure Python: the portable Python ships no crypto libraries ----------
_P = 2 ** 255 - 19
_Q = 2 ** 252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def _h(data):
    return int.from_bytes(hashlib.sha512(data).digest(), "little") % _Q


def _add(a, b):
    x = (a[1] - a[0]) * (b[1] - b[0]) % _P
    y = (a[1] + a[0]) * (b[1] + b[0]) % _P
    c = 2 * a[3] * b[3] * _D % _P
    d = 2 * a[2] * b[2] % _P
    e, f, g, h = y - x, d - c, d + c, y + x
    return (e * f, g * h, f * g, e * h)


def _mul(n, point):
    r = (0, 1, 1, 0)
    while n > 0:
        if n & 1:
            r = _add(r, point)
        point = _add(point, point)
        n >>= 1
    return r


def _equal(a, b):
    return (a[0] * b[2] - b[0] * a[2]) % _P == 0 and (a[1] * b[2] - b[1] * a[2]) % _P == 0


def _recover_x(y, sign):
    if y >= _P:
        return None
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P)
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P:
        x = x * _SQRT_M1 % _P
    if (x * x - x2) % _P:
        return None
    return _P - x if (x & 1) != sign else x


_GY = 4 * pow(5, _P - 2, _P) % _P
_GX = _recover_x(_GY, 0)
_G = (_GX, _GY, 1, _GX * _GY % _P)


def _compress(point):
    zi = pow(point[2], _P - 2, _P)
    x, y = point[0] * zi % _P, point[1] * zi % _P
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _decompress(data):
    if len(data) != 32:
        return None
    y = int.from_bytes(data, "little")
    sign, y = y >> 255, y & ((1 << 255) - 1)
    x = _recover_x(y, sign)
    return None if x is None else (x, y, 1, x * y % _P)


def _expand(seed):
    if len(seed) != 32:
        raise ValueError("The private key must be 32 bytes.")
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def public_key(seed):
    return _compress(_mul(_expand(seed)[0], _G))


def sign(seed, message):
    a, prefix = _expand(seed)
    public = _compress(_mul(a, _G))
    r = _h(prefix + message)
    rs = _compress(_mul(r, _G))
    s = (r + _h(rs + public + message) * a) % _Q
    return rs + int.to_bytes(s, 32, "little")


def verify(public, message, signature):
    if len(public) != 32 or len(signature) != 64:
        return False
    a, r = _decompress(public), _decompress(signature[:32])
    if not a or not r:
        return False
    s = int.from_bytes(signature[32:], "little")
    if s >= _Q:
        return False
    h = _h(signature[:32] + public + message)
    return _equal(_mul(s, _G), _add(r, _mul(h, a)))


# ---------- Catalog and package ----------
def numbers(version):
    return tuple(int(n) for n in version.split("."))


def installed_version():
    try:
        return json.loads((extension_dir() / "manifest.json").read_text(encoding="utf-8-sig"))["version"]
    except (OSError, ValueError, KeyError, TypeError):
        raise UpdateError("Could not read the installed extension version.") from None


def repository():
    m = re.match(r"^https://github\.com/([\w.-]+/[\w.-]+)/releases/", CATALOG)
    if not m:
        raise UpdateError("The update address is not a GitHub repository.")
    return m.group(1)


def beta_catalog():
    """Catalog of the newest Release, pre-releases included. Drafts and odd tags are skipped; the catalog itself
    is still verified against PUBLIC_KEY, so the list only says where to look."""
    repo = repository()
    raw = download(RELEASES.format(repo), LIST_LIMIT, False, accept="application/vnd.github+json")
    try:
        releases = json.loads(raw.decode("utf-8"))
    except ValueError:
        raise UpdateError("The list of versions is unreadable.") from None
    prefix = "https://github.com/" + repo + "/releases/download/"
    best = None
    for rel in releases if isinstance(releases, list) else []:
        if not isinstance(rel, dict) or rel.get("draft"):
            continue
        tag = str(rel.get("tag_name") or "").removeprefix("v")
        if not VERSION.match(tag):
            continue
        url = next((a.get("browser_download_url") for a in rel.get("assets") or []
                    if isinstance(a, dict) and a.get("name") == "catalog.json"), None)
        if isinstance(url, str) and url.startswith(prefix) and (best is None or numbers(tag) > best[0]):
            best = (numbers(tag), url)
    if best is None:
        raise UpdateError("No version has been published yet.")
    return best[1]


def catalog_url(channel="stable"):
    """Catalog URL, and whether file:/// URLs are allowed (local test mode only)."""
    if TEST_OVERRIDE.is_file():
        try:
            value = json.loads(TEST_OVERRIDE.read_text(encoding="utf-8-sig")).get("catalog")
        except (OSError, ValueError, AttributeError):
            value = None
        if isinstance(value, str) and value:
            return value, True
    if channel == "beta":
        return beta_catalog(), False
    return CATALOG, False


def download(url, limit, local, accept="application/octet-stream"):
    if not isinstance(url, str) or not (url.startswith("https://") or local and url.startswith("file:///")):
        raise UpdateError("Invalid update URL.")
    request = urllib.request.Request(url, headers={"User-Agent": "Toolbelt-updater/1", "Accept": accept})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            data = response.read(limit + 1)
    except OSError as exc:
        if getattr(exc, "code", None) == 404:
            raise UpdateError("No version has been published yet.") from None
        raise UpdateError("Cannot reach the update server (" + str(getattr(exc, "reason", exc))[:120] + ").") from None
    if len(data) > limit:
        raise UpdateError("The update file is larger than expected.")
    return data


def open_catalog(raw, local):
    try:
        envelope = json.loads(raw.decode("utf-8"))
        content = envelope["content"]
        signature = base64.b64decode(envelope["signature"], validate=True)
        if not isinstance(content, str):
            raise TypeError
    except (ValueError, KeyError, TypeError):
        raise UpdateError("The update catalog is unreadable.") from None
    if not re.fullmatch(r"[0-9a-f]{64}", PUBLIC_KEY):
        raise UpdateError("Automatic updates are not configured in this package.")
    if not verify(bytes.fromhex(PUBLIC_KEY), content.encode("utf-8"), signature):
        raise UpdateError("The catalog signature does not match. The update was refused.")
    try:
        cat = json.loads(content)
        package = cat["package"]
        ok = (cat.get("format") == 1 and cat.get("product") == PRODUCT and VERSION.match(str(cat.get("version")))
              and re.fullmatch(r"[0-9a-fA-F]{64}", str(package.get("sha256"))) and isinstance(package.get("url"), str)
              and (package["url"].startswith("https://") or local and package["url"].startswith("file:///")))
    except (ValueError, KeyError, TypeError, AttributeError):
        ok = False
    if not ok:
        raise UpdateError("The update catalog has an unknown format.")
    return cat


def extract(data, target):
    total = 0
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise UpdateError("The downloaded package is not a valid .zip file.") from None
    with archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            name = item.filename.replace("\\", "/")
            parts = PurePosixPath(name).parts
            if name.startswith("/") or ".." in parts or not ALLOWED.match(name):
                continue
            total += item.file_size
            if total > EXTRACTED_LIMIT:
                raise UpdateError("The extracted package would be too large.")
            dest = target.joinpath(*parts)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(item) as source, open(dest, "wb") as out:
                shutil.copyfileobj(source, out)


def validate(new, version):
    try:
        manifest = json.loads((new / "extension" / "manifest.json").read_text(encoding="utf-8-sig"))
        current = json.loads((extension_dir() / "manifest.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        raise UpdateError("The new package has no extension manifest.json.") from None
    if manifest.get("version") != version:
        raise UpdateError("The version inside the package does not match the catalog.")
    if manifest.get("key") != current.get("key"):
        raise UpdateError("The new package would change the extension's identity. The update was refused.")
    if not (new / "host" / "bridge.py").is_file() or not (new / "host" / "updater.py").is_file():
        raise UpdateError("The new package has no bridge.")


def mirror(source, target):
    """Make target identical to source. manifest.json goes last."""
    wanted = {p.relative_to(source) for p in source.rglob("*") if p.is_file()}
    for rel in sorted(wanted):
        if rel != Path("manifest.json"):
            dest = target / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source / rel, dest)
    for p in sorted(target.rglob("*"), key=lambda c: len(c.parts), reverse=True):
        rel = p.relative_to(target)
        if p.is_file() and rel not in wanted:
            p.unlink()
        elif p.is_dir() and not any(p.iterdir()):
            p.rmdir()
    shutil.copy2(source / "manifest.json", target / "manifest.json")


def copy_over(source, target):
    """Bridge and root files: copy over, never delete (the bridge registration is generated at install time)."""
    for p in source.rglob("*"):
        if p.is_file():
            dest = target / p.relative_to(source)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, dest)


def swap(new):
    ext = extension_dir()
    backup = WORK / "previous"
    shutil.rmtree(backup, ignore_errors=True)
    shutil.copytree(ext, backup / "extension")
    loose = [p.relative_to(new) for p in new.rglob("*") if p.is_file() and p.parts[len(new.parts)] != "extension"]
    for rel in loose:
        if (ROOT / rel).is_file():
            (backup / "loose" / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / rel, backup / "loose" / rel)
    try:
        mirror(new / "extension", ext)
        for rel in loose:
            (ROOT / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(new / rel, ROOT / rel)
    except OSError as exc:
        # Restore the whole previous version: a half-copied extension does not load.
        with contextlib.suppress(OSError):
            mirror(backup / "extension", ext)
            if (backup / "loose").is_dir():
                copy_over(backup / "loose", ROOT)
        raise UpdateError("Could not swap the files (" + str(exc)[:160] + "). The previous version was kept.") from None
    record_version()


def record_version():
    """Keep the version in install.json in step with the files (informational only)."""
    path = ROOT / "install.json"
    with contextlib.suppress(OSError, ValueError, UpdateError):
        config = json.loads(path.read_text(encoding="utf-8-sig"))
        if isinstance(config, dict):
            config["version"] = installed_version()
            path.write_text(json.dumps(config, indent=2), encoding="utf-8")


@contextlib.contextmanager
def lock():
    WORK.mkdir(exist_ok=True)
    path = WORK / "lock"
    for _ in range(2):
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            break
        except FileExistsError:
            try:
                stale = time.time() - path.stat().st_mtime > 900
            except OSError:
                stale = True
            if not stale:
                raise UpdateError("Another update is in progress.") from None
            path.unlink(missing_ok=True)
    else:
        raise UpdateError("Another update is in progress.")
    try:
        yield
    finally:
        os.close(fd)
        path.unlink(missing_ok=True)


def read_state():
    try:
        value = json.loads((WORK / "state.json").read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def min_gap(every):
    """Shortest time between two automatic checks: the interval chosen in the extension (minutes), less 15 minutes
    so a timer that fires a little early still counts. Older extensions send nothing: INTERVAL."""
    if isinstance(every, int) and not isinstance(every, bool) and 60 <= every <= 1440:
        return (every - 15) * 60 * 1000
    return INTERVAL


def run(req):
    force, apply = req.get("force") is True, req.get("apply") is not False
    saved = read_state()
    now = int(time.time() * 1000)
    if not force and 0 <= now - int(saved.get("checkedAt") or 0) < min_gap(req.get("every")):
        return {**saved, "skipped": True}
    channel = "beta" if req.get("channel") == "beta" else "stable"
    url, local = catalog_url(channel)
    with lock():
        installed = installed_version()
        cat = open_catalog(download(url, CATALOG_LIMIT, local), local)
        available = cat["version"]
        result = {"state": "current", "installed": installed, "available": available, "channel": channel,
                  "notes": str(cat.get("notes") or "")[:2000], "checkedAt": now}
        if numbers(available) > numbers(installed):
            if apply:
                data = download(cat["package"]["url"], PACKAGE_LIMIT, local)
                if hashlib.sha256(data).hexdigest() != cat["package"]["sha256"].lower():
                    raise UpdateError("The downloaded package does not match the published checksum. Nothing was changed.")
                new = WORK / "new"
                shutil.rmtree(new, ignore_errors=True)
                new.mkdir(parents=True)
                try:
                    extract(data, new)
                    validate(new, available)
                    swap(new)
                finally:
                    shutil.rmtree(new, ignore_errors=True)
                result["state"] = "updated"
            else:
                result["state"] = "available"
        with contextlib.suppress(OSError):
            (WORK / "state.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        return result
