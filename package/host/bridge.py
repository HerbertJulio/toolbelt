"""Local Chrome bridge. Binary Native Messaging protocol over stdin/stdout."""

import contextlib
import base64
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.request
import uuid
from urllib.parse import parse_qs, unquote, urlsplit


HOST = Path(__file__).resolve().parent
ROOT = HOST.parent
APP = "app.toolbelt.bridge"
REGISTRY = r"Software\Google\Chrome\NativeMessagingHosts" + "\\" + APP
# Other Chromium browsers that read the same bridge; added only if they already exist for this user.
OTHER_BROWSERS = (r"Software\Microsoft\Edge", r"Software\BraveSoftware\Brave-Browser", r"Software\Chromium")
ORIGIN = "chrome-extension://bjpgfhbhlnjhnffkajdionbkcgilelaa/"
MODES = {"full", "audio", "mute"}
# Audio-only formats: FFmpeg encoder settings and file extension. M4A and Opus keep the site's own track when it
# already has that codec (no quality loss); MP3 and FLAC are always encoded.
AUDIO = {
    "mp3": (["-c:a", "libmp3lame", "-q:a", "2"], ".mp3", None),
    "m4a": (["-c:a", "aac", "-b:a", "192k"], ".m4a", "aac"),
    "opus": (["-c:a", "libopus", "-b:a", "160k"], ".opus", "opus"),
    "flac": (["-c:a", "flac"], ".flac", None),
}
# SponsorBlock categories cut out when asked: paid promotion, self-promotion and "like and subscribe" reminders.
SPONSOR_CATEGORIES = "sponsor,selfpromo,interaction"
API = 4
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# The yt-dlp in the tools folder updates itself: every 2 days, or 6 hours after an extraction error.
UPDATE_EVERY, UPDATE_AFTER_ERROR = 2 * 86400, 6 * 3600


def extension_dir():
    """Folder Chrome loads the extension from. install.json (written by the installer) can name it; default: "extension"."""
    try:
        name = json.loads((ROOT / "install.json").read_text(encoding="utf-8-sig")).get("extensionDir")
    except (OSError, ValueError, AttributeError):
        name = None
    return ROOT / name if isinstance(name, str) and name and "/" not in name and "\\" not in name and name not in (".", "..") else ROOT / "extension"


def bridge_version():
    """Bridge version = version of the extension in the same folder (both ship together in the package and in updates)."""
    try:
        return json.loads((extension_dir() / "manifest.json").read_text(encoding="utf-8-sig"))["version"]
    except (OSError, ValueError, KeyError, TypeError):
        return "0"



class Problem(Exception):
    pass


class Excluded(Problem):
    """Content that should not get a download button."""


class SourceProblem(Problem):
    """The caller can try another complete source of the same video."""


class Cancelled(Problem):
    pass


def windows_job(proc):
    """A private Windows job keeps the child processes under the same control."""
    if os.name != "nt":
        return None
    import ctypes as c
    from ctypes import wintypes as w

    class Limits(c.Structure):
        _fields_ = [("process_time", c.c_int64), ("job_time", c.c_int64), ("flags", w.DWORD),
                    ("min_ws", c.c_size_t), ("max_ws", c.c_size_t), ("active", w.DWORD),
                    ("affinity", c.c_size_t), ("priority", w.DWORD), ("scheduling", w.DWORD)]

    class Extended(c.Structure):
        _fields_ = [("basic", Limits), ("io", c.c_uint64 * 6), ("memory", c.c_size_t * 4)]

    k = c.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
    k.CreateJobObjectW.restype = w.HANDLE
    k.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    k.TerminateJobObject.argtypes = [w.HANDLE, w.UINT]
    k.CloseHandle.argtypes = [w.HANDLE]
    handle = k.CreateJobObjectW(None, None)
    if not handle:
        return None
    limits = Extended()
    limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if k.SetInformationJobObject(handle, 9, c.byref(limits), c.sizeof(limits)) and k.AssignProcessToJobObject(handle, int(proc._handle)):
        return k, handle
    k.CloseHandle(handle)
    return None


def stop_tree(proc, job):
    if job and job[0].TerminateJobObject(job[1], 1):
        return
    if os.name == "nt":
        if proc.poll() is None:
            killer = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
            try:
                subprocess.run([str(killer), "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=8, creationflags=FLAGS)
            except (OSError, subprocess.TimeoutExpired):
                pass
            if proc.poll() is None:
                proc.kill()
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


class Transfer:
    def __init__(self):
        self.lock = threading.RLock()
        self.stopped = False
        self.committed = False
        self.proc = None
        self.job = None

    def check(self):
        if self.stopped:
            raise Cancelled("Download cancelled.")

    def cancel(self):
        with self.lock:
            if self.committed or self.stopped:
                return
            self.stopped = True
            if self.proc is not None:
                stop_tree(self.proc, self.job)

    @contextlib.contextmanager
    def child(self, command, **opts):
        with self.lock:
            self.check()
            proc = subprocess.Popen(command, stdin=subprocess.DEVNULL, start_new_session=os.name != "nt", creationflags=FLAGS, **opts)
            self.proc = proc
            self.job = windows_job(proc)
        try:
            yield proc
            self.check()
        finally:
            with self.lock:
                if proc.poll() is None:
                    stop_tree(proc, self.job)
                if self.job:
                    self.job[0].CloseHandle(self.job[1])
                self.proc = self.job = None
            proc.wait()
            for stream in (proc.stdout, proc.stderr):
                if stream is not None:
                    stream.close()
            self.check()

    def run(self, command, timeout=None, cwd=None):
        with self.child(command, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
            stdout, stderr = proc.communicate(timeout=timeout)
            return subprocess.CompletedProcess(command, proc.returncode, stdout, stderr)

    def publish(self, output, folder, stem, extension):
        with self.lock:
            self.check()
            path = publish(output, folder, stem, extension)
            self.committed = True
            return path


def fragment_url(value):
    parts = urlsplit(value or "")
    path = unquote(parts.path).lower()
    return bool(re.search(r"\.(?:iso\.segment|m4s|cmfv|cmfa|m4f|init|ts)$", path)
                or re.search(r"/(?:init(?:ialization)?|(?:seg(?:ment)?|chunk|fragment)[_-]?\d+)\.(?:mp4|m4a|aac)$", path)
                or any(v.lower() in {"iso.segment", "video/iso.segment", "audio/iso.segment"}
                       for values in parse_qs(parts.query).values() for v in values))


def linkedin(req):
    for value in (req.get("url"), req.get("referer")):
        host = (urlsplit(value or "").hostname or "").lower()
        if any(host == d or host.endswith("." + d) for d in ("linkedin.com", "licdn.com")):
            return True
    return False


def media_failure(raw, fallback):
    lower = raw.lower()
    if "iso.segment" in lower and ("unusual" in lower or "safety" in lower or "extension" in lower):
        return SourceProblem("The site offered an isolated fragment of the video.")
    if "requested format is not available" in lower or "requested format not available" in lower:
        return SourceProblem("The source does not offer the requested combination.")
    msg = diagnostic(raw, fallback)
    if "DRM" in msg:
        return Excluded(msg)
    if any(k in lower for k in ("http error 403", "http error 404", "http error 410", "unable to download video data")):
        return SourceProblem(msg)
    return Problem(msg)


def local_tool(name):
    filename = name + (".exe" if os.name == "nt" else "")
    for folder in (ROOT / "tools", HOST):
        candidate = folder / filename
        if candidate.is_file():
            return str(candidate)
    return None


def tool(name):
    return local_tool(name) or shutil.which(name + (".exe" if os.name == "nt" else ""))


def refresh_downloader(urgent=False):
    """Updates the yt-dlp in the tools folder in the background. Sites change and yt-dlp keeps up."""
    path = local_tool("yt-dlp")
    if os.name != "nt" or not path or Path(path).parent != ROOT / "tools":
        return
    stamp = ROOT / "tools" / "yt-dlp.verified"
    try:
        if time.time() - stamp.stat().st_mtime < (UPDATE_AFTER_ERROR if urgent else UPDATE_EVERY):
            return
    except OSError:
        pass
    try:
        stamp.write_text(time.strftime("%Y-%m-%d %H:%M"), encoding="utf-8")
    except OSError:
        return
    detached = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP: outlives the bridge.
    for breakaway in (0x01000000, 0):  # CREATE_BREAKAWAY_FROM_JOB, when the browser allows it.
        try:
            subprocess.Popen([path, "--ignore-config", "-U"], cwd=str(ROOT / "tools"), stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=detached | breakaway)
            return
        except OSError:
            continue


def binaries():
    yt = tool("yt-dlp")
    if yt:
        downloader = [yt]
    elif importlib.util.find_spec("yt_dlp"):
        downloader = [sys.executable, "-m", "yt_dlp"]
    else:
        raise Problem("yt-dlp not found. Install yt-dlp or put yt-dlp.exe in the tools folder.")
    return downloader, tool("ffmpeg")


def destination():
    locations = [ROOT / "download-folder.txt"]
    batch = shutil.which("yt.bat") if os.name == "nt" else None
    if batch:
        locations.append(Path(batch).resolve().with_name("download-folder.txt"))
    for file in locations:
        if file.is_file():
            value = file.read_text(encoding="utf-8-sig").strip().strip('"')
            path = Path(os.path.expandvars(value)).expanduser()
            if not value or not path.is_absolute():
                raise Problem("Write a full path in download-folder.txt.")
            return path
    return Path.home() / "Downloads" / "Videos"


def checked_url(value):
    if not isinstance(value, str) or len(value) > 24576 or any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise Problem("Invalid video address.")
    try:
        u = urlsplit(value)
        if u.scheme not in ("http", "https") or not u.hostname or u.username is not None or u.password is not None:
            raise ValueError()
        u.port  # Also validates the port, if one is given.
    except ValueError:
        raise Problem("The player must provide an HTTP or HTTPS address.") from None
    return value


def read_frame(stream, eof_ok=False):
    header = stream.read(4)
    if not header and eof_ok:
        return None
    if len(header) != 4:
        raise Problem("Incomplete message.")
    length, = struct.unpack("<I", header)
    if length < 2 or length > 1048576:
        raise Problem("Invalid message size.")
    body = stream.read(length)
    if len(body) != length:
        raise Problem("Incomplete message.")
    req = json.loads(body.decode("utf-8"))
    if not isinstance(req, dict):
        raise Problem("Invalid message.")
    return req


def send(obj):
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(data)) + data)
    sys.stdout.buffer.flush()


def diagnostic(stderr, fallback):
    lines = [s.strip() for s in stderr.splitlines() if s.strip()]
    errors = [s for s in lines if "error" in s.lower()]
    detail = (errors or lines or [""])[-1]
    detail = re.sub(r"https?://\S+", "[address]", detail)
    lower = stderr.lower()
    if "drm" in lower and ("protect" in lower or "only drm" in lower):
        return "This video uses DRM. Protected content cannot be downloaded."
    if "sign in" in lower or "login required" in lower or "log in" in lower or "http error 403" in lower:
        return "The site denied access. For content from your account, check the cookies.txt used by the bridge."
    if "requested format is not available" in lower:
        return "The site no longer offers this combination. Check the options again or choose the original quality."
    if "unsupported url" in lower:
        return "yt-dlp does not recognize this video source yet."
    return (fallback + (" " + detail[:320] if detail else "")).strip()


@contextlib.contextmanager
def common_args(req):
    address = checked_url(req.get("url"))
    if fragment_url(address):
        raise SourceProblem("The given source is an isolated fragment of the video.")
    args = ["--ignore-config", "--no-playlist", "--color", "never", "--encoding", "utf-8", "--socket-timeout", "22"]
    deno = local_tool("deno")
    if deno:
        # YouTube needs a JavaScript runtime to unlock every quality. yt-dlp finds a Deno on PATH by itself.
        args += ["--js-runtimes", "deno:" + deno]
    ref = req.get("referer")
    if ref:
        parts = urlsplit(checked_url(ref))
        args += ["--referer", parts.scheme + "://" + parts.netloc + "/"]
    with tempfile.TemporaryDirectory(prefix="yt-options-") as scratch:
        # yt-dlp may rewrite its cookie jar. Each run gets its own copy.
        jar = req.get("cookies")
        cookiefile = ROOT / "cookies.txt"
        copy = Path(scratch) / "cookies.txt"
        if isinstance(jar, str) and jar.startswith("# Netscape") and len(jar) < 900000:
            # Session sent by the extension for this video's domain only; the file goes away with the temp folder.
            copy.write_text(jar, encoding="utf-8")
            args += ["--cookies", str(copy)]
        elif cookiefile.is_file():
            shutil.copyfile(cookiefile, copy)
            args += ["--cookies", str(copy)]
        yield args, address


def dimensions(value):
    return value if type(value) is int and 0 < value <= 65535 else 0


def describe(info):
    if info.get("entries") is not None:
        entries = info["entries"]
        if len(entries) != 1 or not isinstance(entries[0], dict):
            raise SourceProblem("The page returned a collection without identifying this player's file.")
        info = entries[0]
    if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming"):
        raise Excluded("Live or scheduled stream.")
    formats = info.get("formats") or [info]
    if info.get("media_type") in ("photo", "image"):
        raise Excluded("This post contains an image.")
    clear = [f for f in formats if f.get("has_drm") is not True and str(f.get("ext") or "").lower() not in
             {"mhtml", "jpg", "jpeg", "png", "gif", "webp", "avif", "json", "html"}
             and not (f.get("vcodec") == "none" and f.get("acodec") == "none")]
    if info.get("has_drm") is True or not clear:
        raise Excluded("Protected media or no available formats.")
    clear = [f for f in clear if str(f.get("ext") or "").lower() not in {"iso.segment", "m4s", "cmfv", "cmfa", "init", "m4f"}
             and (not fragment_url(f.get("url")) or (f.get("manifest_url") and f.get("fragments")))]
    if not clear:
        raise SourceProblem("The page only listed fragments of the video.")
    videos = [f for f in clear if f.get("vcodec") != "none"]
    separate_audio = any(f.get("vcodec") == "none" and f.get("acodec") != "none" for f in clear)

    def size(f):
        value = f.get("filesize") or f.get("filesize_approx") or 0
        return int(value) if isinstance(value, (int, float)) and value > 0 else 0
    audio_size = max((size(f) for f in clear if f.get("vcodec") == "none" and f.get("acodec") != "none"), default=0)
    qualities = {}
    for f in videos:
        height, width = dimensions(f.get("height")), dimensions(f.get("width"))
        if height:
            item = qualities.setdefault(height, {"height": height, "width": 0, "sound": False, "bytes": 0})
            item["width"] = max(item["width"], width)
            item["sound"] |= separate_audio or f.get("acodec") != "none"
            # Final file estimate: largest variant at this height, plus the audio track when it comes separately.
            own = size(f)
            if own:
                item["bytes"] = max(item["bytes"], own + (audio_size if f.get("acodec") == "none" else 0))
    if not videos:
        raise Excluded("The source contains audio only.")
    best = max(videos, key=lambda f: (dimensions(f.get("height")), f.get("tbr") or 0))
    estimated = size(best)
    if best.get("acodec") == "none" and separate_audio and estimated:
        estimated = estimated + audio_size if audio_size else 0
    duration = info.get("duration") or 0
    mp3_bytes = int(duration * 23750) if isinstance(duration, (int, float)) and duration > 0 else 0
    thumbs = [t for t in (info.get("thumbnails") or []) if isinstance(t, dict) and t.get("url")]
    thumbs.sort(key=lambda t: abs((dimensions(t.get("width")) or 999) - 360))
    poster = next((u for u in [*(t["url"] for t in thumbs), info.get("thumbnail")]
                   if isinstance(u, str) and u.startswith(("https://", "http://")) and len(u) <= 8192), "")
    return {"api": API, "previewVersion": 1, "poster": poster, "title": str(info.get("title") or "Video")[:200], "audioBytes": mp3_bytes,
            "video": bool(videos), "audio": any(f.get("acodec") != "none" for f in clear),
            "creator": str(info.get("uploader") or info.get("channel") or info.get("creator") or "")[:140],
            "duration": info.get("duration") or 0, "width": dimensions(best.get("width")),
            "height": dimensions(best.get("height")), "fps": max((f.get("fps") or 0 for f in videos), default=0),
            "bytes": estimated, "date": str(info.get("upload_date") or "")[:8],
            "subtitles": bool(info.get("subtitles") or info.get("automatic_captions")),
            "containers": sorted({str(f["ext"]) for f in videos if f.get("ext")})[:16],
            "qualities": sorted(qualities.values(), key=lambda q: -q["height"])}


def inspect(req, control=None):
    yt, ffmpeg = binaries()
    if not ffmpeg:
        raise Problem("FFmpeg not found. Check the tools in the installer.")
    with common_args(req) as (args, url):
        preselect = ["-f", "/".join(transport_spec("mute", 0, source) for source in ("https", "hls", "all"))] if linkedin(req) else []
        parts = urlsplit(url)
        instagram_post = (parts.hostname or "").split(".")[-2:] == ["instagram", "com"] and bool(
            re.match(r"^/(?:[\w.]+/)?(?:p|reels?|tv)/[\w-]+", parts.path))
        proc = (control or Transfer()).run(yt + args + preselect + ["--playlist-end", "32" if instagram_post else "2",
                                           "--dump-single-json", "--", url], timeout=90)
    if proc.returncode:
        raise media_failure(proc.stderr.decode("utf-8", "replace"), "Could not look up the video.")
    data = json.loads(proc.stdout)
    if instagram_post and data.get("entries"):
        items = []
        for i, entry in enumerate(data["entries"], 1):
            if not isinstance(entry, dict):
                continue
            try:
                item = describe(entry)
            except (Excluded, SourceProblem):
                continue
            item["entry"] = dimensions(entry.get("playlist_index")) or i
            items.append(item)
        if not items:
            raise Excluded("No recorded video available in this post.")
        # Even a single video may be the second item of a mixed post.
        return {**items[0], "entries": items}
    return describe(data)


def selected_item(req):
    index = req.get("entry", 0)
    if type(index) is not int or not 0 <= index <= 10000:
        raise Problem("Invalid video index.")
    return ["--playlist-items", str(index)] if index else ["--playlist-end", "1"]


def playlist(req, control):
    parsed = urlsplit(checked_url(req.get("url")))
    host = parsed.hostname or ""
    list_id = parse_qs(parsed.query).get("list", [""])[0]
    start = req.get("start", 1)
    if not (host in {"youtube.com", "youtu.be"} or host.endswith(".youtube.com")) or not re.fullmatch(r"[\w-]{2,160}", list_id, re.ASCII):
        raise Problem("Enter a YouTube playlist link that contains list=.")
    if type(start) is not int or not 1 <= start <= 10000000:
        raise Problem("Invalid playlist page.")
    url = "https://www.youtube.com/playlist?list=" + list_id
    yt, _ = binaries()
    page_size = 64
    with common_args({"url": url}) as (args, _):
        proc = control.run(yt + args + ["--yes-playlist", "--flat-playlist", "--skip-download",
                           "--playlist-items", f"{start}:{start + page_size}", "--dump-single-json", "--", url], timeout=100)
    if proc.returncode:
        raise media_failure(proc.stderr.decode("utf-8", "replace"), "Could not look up the playlist.")
    data = json.loads(proc.stdout)
    entries = data.get("entries")
    if not isinstance(entries, list):
        raise Problem("YouTube did not return a list of videos.")
    items = list_items(entries[:page_size], start)
    return {"listId": list_id, "title": str(data.get("title") or "YouTube playlist")[:160], "items":items,
            "next": start + page_size if len(entries) > page_size else None}


def list_items(entries, start=1):
    """Flat yt-dlp entries as the extension's list items. Deleted, private, live and upcoming videos are unavailable."""
    items = []
    for i, entry in enumerate(entries, start):
        entry = entry if isinstance(entry, dict) else {}
        vid = str(entry.get("id") or "")
        title = str(entry.get("title") or vid or "Unavailable video")[:180]
        available = bool(re.fullmatch(r"[A-Za-z0-9_-]{11}", vid)) and title.lower() not in {
            "[deleted video]", "[private video]", "[unavailable video]"} and entry.get("live_status") not in {"is_live", "is_upcoming"} and not entry.get("is_live")
        items.append({"videoId":vid if available else "", "title":title, "number":i, "available":available,
                      "duration":entry.get("duration") or 0})
    return items


CHANNEL_PATH = re.compile(r"^/(@[^/?#\s]{1,100}|channel/UC[\w-]{22}|c/[^/?#\s]{1,100}|user/[^/?#\s]{1,100})(?:/|$)")


def channel(req, control):
    """Newest uploads of a YouTube channel (the Videos tab: no Shorts, no live streams), newest first."""
    parsed = urlsplit(checked_url(req.get("url")))
    host = (parsed.hostname or "").lower()
    match = CHANNEL_PATH.match(parsed.path)
    if not (host == "youtube.com" or host.endswith(".youtube.com")) or not match:
        raise Problem("Open a YouTube channel page (youtube.com/@name) to follow it.")
    limit = req.get("limit", 20)
    if type(limit) is not int or not 1 <= limit <= 50:
        raise Problem("Invalid number of videos.")
    url = "https://www.youtube.com/" + match.group(1) + "/videos"
    yt, _ = binaries()
    with common_args({"url": url}) as (args, _):
        proc = control.run(yt + args + ["--yes-playlist", "--flat-playlist", "--skip-download",
                           "--playlist-end", str(limit), "--dump-single-json", "--", url], timeout=100)
    if proc.returncode:
        raise media_failure(proc.stderr.decode("utf-8", "replace"), "Could not look up the channel.")
    data = json.loads(proc.stdout)
    channel_id = str(data.get("channel_id") or data.get("id") or "")
    entries = data.get("entries")
    if not re.fullmatch(r"UC[\w-]{22}", channel_id, re.ASCII) or not isinstance(entries, list):
        raise Problem("YouTube did not return this channel's videos.")
    name = str(data.get("channel") or data.get("uploader") or data.get("title") or "YouTube channel")
    name = re.sub(r"\s+-\s+Videos$", "", name)[:120]
    return {"channelId": channel_id, "title": name, "url": "https://www.youtube.com/channel/" + channel_id,
            "items": list_items(entries[:limit])}


def format_spec(mode, height, audio="mp3"):
    if mode not in MODES or type(height) is not int or not 0 <= height <= 65535:
        raise Problem("Invalid download option.")
    limit = "[height=" + str(height) + "]" if height else ""
    if mode == "audio":
        # Prefer a track that can be kept as it is; any audio otherwise.
        return {"m4a": "ba[acodec^=mp4a]/ba/b", "opus": "ba[acodec=opus]/ba/b"}.get(audio, "ba/b")
    if mode == "mute":
        return "bv*" + limit
    return "bv*" + limit + "+ba/b" + limit


def transport_spec(mode, height, source):
    limit = "[height=" + str(height) + "]" if height else ""
    transport = {"https": "[protocol=https]", "hls": "[protocol^=m3u8]", "all": ""}[source]
    safe = transport + "[ext!=iso.segment][ext!=m4s][ext!=cmfv][ext!=cmfa]"
    video = safe + ("[ext=mp4]" if source == "https" else "") + limit
    if mode == "audio":
        return "ba" + safe + "/b" + video
    if mode == "mute":
        return "bv*" + video
    return "bv*" + video + "+ba" + safe + "/b" + video


def speed_text(raw):
    match = re.search(r"([\d.]+)\s*([KMG]?)i?B/s", raw or "")
    if not match:
        return ""
    value = float(match[1]) * {"": 1, "K": 1024, "M": 1024 ** 2, "G": 1024 ** 3}[match[2]]
    for unit, scale in (("GB/s", 1e9), ("MB/s", 1e6), ("KB/s", 1e3)):
        if value >= scale:
            number = value / scale
            return (f"{number:.1f}" if number < 100 else f"{number:.0f}") + " " + unit
    return f"{value:.0f} B/s"


def eta_text(raw):
    match = re.fullmatch(r"(?:(\d+):)?(\d{1,2}):(\d{2})", (raw or "").strip())
    if not match:
        return ""
    hours, minutes, seconds = int(match[1] or 0), int(match[2]), int(match[3])
    return (f"{hours}:{minutes:02d}:{seconds:02d}" if hours else f"{minutes}:{seconds:02d}")


def acquire(command, working, report, control=None):
    tail = []
    last = None
    sent = 0.0
    stage = "Downloading"
    ctl = control or Transfer()
    with ctl.child(command, cwd=working, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                   text=True, encoding="utf-8", errors="replace") as proc:
        for raw in proc.stdout:
            ctl.check()
            line = raw.strip()
            if line.startswith("PROGRESS "):
                parts = line[9:].split("|")
                number = re.search(r"(\d+(?:[.]\d+)?)%", parts[0])
                percent = min(100, int(float(number[1]))) if number else None
                now = time.monotonic()
                if percent != last or now - sent > 0.8:
                    report(stage, percent, speed_text(parts[1] if len(parts) > 1 else ""), eta_text(parts[2] if len(parts) > 2 else ""))
                    last, sent = percent, now
            elif line.startswith("[download] Destination:"):
                name = line.rsplit(".", 1)[-1].lower()
                stage = "Downloading audio" if name in {"m4a", "mp3", "opus", "aac", "ogg", "oga", "weba"} else "Downloading video"
                report(stage, 0)
            elif line.startswith("[Merger]"):
                report("Merging video and audio", None)
            elif line:
                tail = (tail + [line[-1200:]])[-16:]
        if proc.wait():
            ctl.check()
            raise media_failure("\n".join(tail), "The download failed.")


def clip_bounds(value):
    if value is None:
        return 0, None
    if not isinstance(value, dict):
        raise Problem("Invalid clip.")
    start, end = value.get("start", 0), value.get("end")
    for n in (start,) if end is None else (start, end):
        if type(n) is not int or not 0 <= n <= 2**53 - 1:
            raise Problem("Clip times must be positive, in milliseconds.")
    if end is not None and end <= start:
        raise Problem("The clip end must come after its start.")
    return start, end


def audio_codec(source, ffmpeg, control):
    probe = tool("ffprobe") or str(Path(ffmpeg).with_name("ffprobe" + Path(ffmpeg).suffix))
    try:
        result = control.run([probe, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name",
                              "-of", "csv=p=0", str(source)], timeout=30)
        return result.stdout.decode("ascii", "replace").strip().lower()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def convert(ffmpeg, source, output, mode, report, clip=None, control=None, audio="mp3"):
    ctl = control or Transfer()
    start, end = clip_bounds(clip)
    cutting = bool(start or end is not None)
    args = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    if cutting:
        probe = tool("ffprobe") or str(Path(ffmpeg).with_name("ffprobe" + Path(ffmpeg).suffix))
        result = ctl.run([probe, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(source)], timeout=40)
        try:
            duration = float(result.stdout.strip())
        except ValueError:
            duration = 0
        if not math.isfinite(duration) or duration <= 0 or start >= duration * 1000 or (end is not None and end > duration * 1000 + 500):
            raise Problem("The range goes past the length of the received file, or the length could not be confirmed.")
        if start:
            args += ["-ss", f"{start / 1000:.3f}"]
    args += ["-i", str(source)]
    if end is not None:
        args += ["-t", f"{(end - start) / 1000:.3f}"]
    if mode == "audio":
        encode, _, keep = AUDIO[audio]
        same = keep and not cutting and audio_codec(source, ffmpeg, ctl) == keep
        options = ["-map", "0:a:0", "-vn"] + (["-c:a", "copy"] if same else encode)
    else:
        options = ["-map", "0:v:0", "-c:v", "libx264" if cutting else "copy"]
        options += ["-an"] if mode == "mute" else ["-map", "0:a:0", "-c:a", "aac" if cutting else "copy"]
        if cutting:
            options += ["-preset", "veryfast", "-crf", "18"]
        options += ["-movflags", "+faststart"]

    def run(opts):
        return ctl.run(args + opts + [str(output)])

    result = run(options)
    if result.returncode and not cutting and mode != "audio" and b"matches no streams" not in result.stderr:
        report("Converting the video to MP4", None)
        options[options.index("-c:v") + 1] = "libx264"
        if mode == "full":
            options[options.index("-c:a") + 1] = "aac"
        result = run(options)
    if result.returncode:
        if b"matches no streams" in result.stderr and mode in {"full", "audio"}:
            raise Problem("The received file does not contain the requested track. If it only has video, choose MP4 without audio.")
        raise Problem(diagnostic(result.stderr.decode("utf-8", "replace"), "FFmpeg could not prepare the file."))
    if not output.is_file() or output.stat().st_size == 0:
        raise Problem("FFmpeg did not produce a complete file.")


def embed_cover(ffmpeg, output, cover, mode, audio, control):
    """Put the video's thumbnail inside the file as its cover. An extra: on any failure the file stays as it was."""
    if not cover.is_file() or cover.stat().st_size == 0 or (mode == "audio" and audio == "opus"):
        return False
    covered = output.with_name("covered" + output.suffix)
    if mode == "audio":
        options = ["-map", "0:a", "-map", "1:0", "-c", "copy", "-disposition:v:0", "attached_pic"]
        options += ["-id3v2_version", "3"] if audio == "mp3" else []
    else:
        # The cover comes after the real video track, so players and video_height() keep using v:0.
        # Only the media tracks: the MP4 chapter track is rebuilt from the chapters, never copied as data.
        options = ["-map", "0:v:0", "-map", "0:a?", "-map", "1:0", "-c", "copy", "-disposition:v:1", "attached_pic", "-movflags", "+faststart"]
    try:
        result = control.run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", str(output), "-i", str(cover)]
                             + options + [str(covered)], timeout=300)
    except (OSError, subprocess.TimeoutExpired):
        covered.unlink(missing_ok=True)
        return False
    if result.returncode or not covered.is_file() or covered.stat().st_size < output.stat().st_size // 2:
        covered.unlink(missing_ok=True)
        return False
    os.replace(covered, output)
    return True


RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}


def clean_name(text, limit=110):
    """Readable name that is valid on Windows, keeping accented letters."""
    value = unicodedata.normalize("NFC", str(text or ""))
    value = re.sub(r'[\x00-\x1f\x7f<>:"/\\|?*]+', " ", value)
    value = re.sub(r"[#@]\w+", "", value) if len(value) > limit else value
    value = re.sub(r"\s+", " ", value).strip(" .-_")
    if len(value) > limit:
        value = value[:limit].rsplit(" ", 1)[0] if " " in value[:limit] else value[:limit]
        value = value.rstrip(" .-_,;")
    if not value:
        value = "Video"
    if value.split(".")[0].upper() in RESERVED:
        value = "_" + value
    return value


def clock(ms):
    seconds = int(ms // 1000)
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return (f"{hours}h{minutes:02d}m{secs:02d}s" if hours else f"{minutes}m{secs:02d}s")


def publish(output, folder, stem, extension):
    # Exclusive reservation: two tabs downloading the same video do not overwrite each other's files.
    index = 1
    while True:
        extra = " (" + str(index) + ")" if index > 1 else ""
        target = folder / (stem + extra + extension)
        try:
            with target.open("xb"):
                pass
        except FileExistsError:
            index += 1
            continue
        try:
            os.replace(output, target)
        except OSError:
            target.unlink(missing_ok=True)
            raise
        return target


def received_file(folder, record_name):
    record = folder / record_name
    if not record.is_file():
        raise SourceProblem("The site did not deliver a complete file.")
    paths = record.read_text(encoding="utf-8-sig").splitlines()
    if len(paths) != 1:
        raise Problem("Could not identify a single file from the player.")
    source = (folder / paths[0]).resolve()
    if source.parent != folder.resolve() or not source.is_file() or source.stat().st_size == 0:
        raise SourceProblem("The file reported by yt-dlp was not found.")
    return source


def confirm_tracks(source, mode, height, ffmpeg, control=None):
    probe = tool("ffprobe") or str(Path(ffmpeg).with_name("ffprobe" + Path(ffmpeg).suffix))
    result = (control or Transfer()).run([probe, "-v", "error", "-show_entries", "stream=codec_type,height:stream_disposition=attached_pic",
                                          "-of", "json", str(source)], timeout=45)
    if result.returncode:
        raise SourceProblem("This version does not contain a usable media file.")
    tracks = json.loads(result.stdout).get("streams") or []
    video = next((t for t in tracks if t.get("codec_type") == "video" and not t.get("disposition", {}).get("attached_pic")), None)
    audio = any(t.get("codec_type") == "audio" for t in tracks)
    if (mode != "audio" and (not video or height and video.get("height") != height)) or (mode != "mute" and not audio):
        raise SourceProblem("The delivered version lacks the chosen tracks or resolution.")


def video_height(path, ffmpeg, control):
    probe = tool("ffprobe") or str(Path(ffmpeg).with_name("ffprobe" + Path(ffmpeg).suffix))
    try:
        result = control.run([probe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                              "-of", "json", str(path)], timeout=30)
        stream = (json.loads(result.stdout).get("streams") or [{}])[0]
        width, height = dimensions(stream.get("width")), dimensions(stream.get("height"))
        return min(width, height) if width and height else height
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return 0


def subtitles(yt, args, url, req, work, dest, stem, ffmpeg):
    """Subtitles are an extra: a failure here does not undo the video already saved."""
    folder = work / "subtitles"
    folder.mkdir(exist_ok=True)
    try:
        subprocess.run(yt + args + selected_item(req) + ["--skip-download", "--write-subs", "--write-auto-subs",
                       "--sub-langs", "pt-BR,pt,pt-PT,en,-live_chat", "--convert-subs", "srt",
                       "--ffmpeg-location", str(Path(ffmpeg).parent), "-o", "sub.%(ext)s", "--", url],
                       cwd=folder, capture_output=True, timeout=120, creationflags=FLAGS)
    except (OSError, subprocess.TimeoutExpired):
        return
    for found in sorted(folder.glob("sub.*.srt"))[:4]:
        lang = found.name[4:-4]
        try:
            publish(found, dest, stem, "." + clean_name(lang, 20) + ".srt")
        except OSError:
            continue


def download(req, report, control=None):
    ctl = control or Transfer()
    mode, height = req.get("mode"), req.get("height", 0)
    start, end = clip_bounds(req.get("clip"))
    audio = req.get("audio") if req.get("audio") in AUDIO else "mp3"
    selection = format_spec(mode, height, audio)
    unknown_height = req.get("sourceHeightUnknown") is True
    if unknown_height:
        selection = format_spec(mode, 0, audio)
    embed = req.get("embed") is True
    yt, ffmpeg = binaries()
    if not ffmpeg:
        raise Problem("FFmpeg not found. Install it or put ffmpeg.exe and ffprobe.exe in the tools folder.")
    dest = destination()
    # Playlists go into a folder named after the playlist, inside the download folder.
    sub = req.get("subfolder")
    if isinstance(sub, str) and sub.strip():
        dest = dest / clean_name(sub, 80)
    dest.mkdir(exist_ok=True, parents=True)
    with common_args(req) as (args, url), tempfile.TemporaryDirectory(prefix=".yt-local-", dir=dest) as tmp:
        work = Path(tmp)
        record_name = "result.txt"
        report("Starting download", None)
        cmd = yt + args + selected_item(req) + ["--match-filter", "!is_live", "--restrict-filenames",
                           "--windows-filenames", "--newline", "--progress", "--progress-delta", "1",
                           "--progress-template", "download:PROGRESS %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
                           "--no-simulate", "--ffmpeg-location", str(Path(ffmpeg).parent),
                           "--merge-output-format", "mkv", "-f", selection, "-S", "res,vcodec:h264,acodec:aac",
                           "-o", "media_%(id).32s.%(ext)s",
                           "--print-to-file", "after_move:filepath", record_name,
                           "--print-to-file", "after_move:%(title)s", "title.txt"]
        if embed:
            # Title, artist, date and chapters go into the downloaded file; FFmpeg keeps them in the final one.
            cmd += ["--embed-metadata", "--embed-chapters", "--write-thumbnail", "--convert-thumbnails", "jpg",
                    "-o", "thumbnail:cover.%(ext)s"]
        host = (urlsplit(url).hostname or "").lower()
        youtube = host in {"youtube.com", "youtu.be"} or host.endswith(".youtube.com")
        if req.get("sponsor") is True and youtube and not (start or end is not None):
            # Clips keep the original timeline: the times the user chose would no longer match after a cut.
            cmd += ["--sponsorblock-remove", SPONSOR_CATEGORIES]
        cmd += ["--", url]
        variants = [selection]
        is_linkedin = linkedin(req)
        if is_linkedin:
            best = dimensions(req.get("bestHeight")) if mode != "audio" else 0
            heights = [0] if unknown_height else list(dict.fromkeys([height or best, height]))
            variants = [transport_spec(mode, h, source) for h in heights for source in ("https", "hls", "all")]
        for index, variant in enumerate(variants):
            incoming = work / str(index)
            incoming.mkdir()
            cmd[cmd.index("-f") + 1] = variant
            try:
                acquire(cmd, incoming, report, ctl)
                source = received_file(incoming, record_name)
                if is_linkedin or unknown_height:
                    confirm_tracks(source, mode, height, ffmpeg, ctl)
                break
            except SourceProblem:
                if index + 1 == len(variants):
                    raise
                report("Trying another version of the same video", None)
                shutil.rmtree(incoming)
        extension = AUDIO[audio][1] if mode == "audio" else ".mp4"
        ready = work / "final"
        ready.mkdir()
        output = ready / ("media" + extension)
        report({"audio": "Converting to " + {"mp3": "MP3", "m4a": "M4A", "opus": "Opus", "flac": "FLAC"}[audio],
                "mute": "Removing the audio track", "full": "Preparing the MP4"}[mode], None)
        cutting = bool(start or end is not None)
        if cutting:
            report("Cutting the clip", None)
        convert(ffmpeg, source, output, mode, report, req.get("clip"), ctl, audio)
        if embed:
            # Without a thumbnail, or for a format that takes none, the file is simply saved without a cover.
            report("Adding the cover", None)
            embed_cover(ffmpeg, output, source.parent / "cover.jpg", mode, audio, ctl)
        titled = source.parent / "title.txt"
        title = titled.read_text(encoding="utf-8-sig").strip().splitlines()[0] if titled.is_file() and titled.stat().st_size else ""
        title = clean_name(title or req.get("title") or source.stem)
        tags = []
        if mode != "audio":
            real = video_height(output, ffmpeg, ctl) or height
            tags.append((str(real) + "p" if real else "original") + (" no audio" if mode == "mute" else ""))
        if cutting:
            tags.append("clip " + clock(start) + "-" + (clock(end) if end is not None else "end"))
        position = req.get("order", 0)
        prefix = f"{position:03d} - " if type(position) is int and 0 < position <= 9999999 else ""
        stem = prefix + title + (" [" + ", ".join(tags) + "]" if tags else "")
        path = ctl.publish(output, dest, stem, extension)
        if req.get("subs") is True and mode != "audio":
            report("Downloading subtitles", None)
            subtitles(yt, args, url, req, work, dest, path.stem, ffmpeg)
    file = {"name": path.name, "folder": str(dest)}
    try:
        file["receipt"] = remember_output(path)
    except OSError:
        file["notice"] = "File saved. Windows did not allow saving the shortcut for Explorer."
    return file


def receipt_dir():
    return Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "ClipSaver" / "receipts"


def preview_command(args, folder, timeout):
    with subprocess.Popen(args, cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                          start_new_session=os.name != "nt", creationflags=FLAGS) as proc:
        try:
            _, errors = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            if os.name == "nt":
                killer = Path(os.environ["SystemRoot"]) / "System32" / "taskkill.exe"
                subprocess.run([str(killer), "/PID", str(proc.pid), "/T", "/F"], capture_output=True, creationflags=FLAGS)
            else:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            proc.kill()
            proc.communicate()
            raise Problem("The site took too long to provide the preview.") from None
        if proc.returncode:
            raise media_failure(errors.decode("utf-8", "replace"), "The source did not provide a preview.")


def preview(req):
    yt, ffmpeg = binaries()
    if not ffmpeg:
        raise Problem("The preview needs FFmpeg.")
    with common_args(req) as (args, url), tempfile.TemporaryDirectory(prefix="clipsaver-preview-") as temp:
        folder = Path(temp)
        fmt = "/".join(transport_spec("mute", 0, source) for source in ("https", "hls", "all")) if linkedin(req) else "bv*"
        preview_command(yt + args + selected_item(req) + ["--match-filter", "!is_live", "--no-simulate", "--no-progress",
                        "--retries", "1", "--fragment-retries", "1", "--ffmpeg-location", str(Path(ffmpeg).parent),
                        "-f", fmt, "-S", "res:360", "--download-sections", "*0-4", "-o", "clip.%(ext)s",
                        "--print-to-file", "after_move:filepath", "result.txt", "--", url], folder, 55)
        source = received_file(folder, "result.txt")
        output = folder / "preview.mp4"
        preview_command([ffmpeg, "-nostdin", "-loglevel", "error", "-y", "-i", str(source), "-t", "4", "-map", "0:v:0",
                        "-an", "-sn", "-dn", "-vf", "fps=8,scale=320:240:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
                        "-c:v", "libx264", "-threads", "1", "-preset", "veryfast", "-pix_fmt", "yuv420p",
                        "-crf", "28", "-maxrate", "350k", "-bufsize", "350k", "-movflags", "+faststart", str(output)], folder, 25)
        if not output.is_file() or not 0 < output.stat().st_size <= 480000:
            raise Problem("The source did not produce a compact preview.")
        return {"mime": "video/mp4", "base64": base64.b64encode(output.read_bytes()).decode("ascii")}


def remember_output(path):
    folder = receipt_dir()
    folder.mkdir(parents=True, exist_ok=True)
    token = uuid.uuid4().hex
    with (folder / (token + ".json")).open("x", encoding="utf-8") as f:
        json.dump(str(path.resolve()), f, ensure_ascii=False)
    for old in folder.glob("*.json"):
        try:
            if old.stat().st_mtime < time.time() - 60 * 86400:
                old.unlink(missing_ok=True)
        except OSError:
            continue
    return token


def saved_path(token):
    if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{32}", token):
        raise Problem("Invalid download receipt.")
    try:
        path = Path(json.loads((receipt_dir() / (token + ".json")).read_text(encoding="utf-8")))
    except (OSError, ValueError, TypeError):
        raise Problem("The shortcut for this download has expired.") from None
    if not path.is_absolute() or not path.is_file():
        raise Problem("The file was moved or deleted.")
    return path


def reveal(token):
    path = saved_path(token)
    if os.name != "nt":
        raise Problem("Explorer is only available on Windows.")
    # The path came from the receipt written by the bridge. No path is accepted from the site.
    explorer = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "explorer.exe"
    try:
        subprocess.Popen([str(explorer), "/select,", str(path)], creationflags=FLAGS)
    except OSError:
        os.startfile(str(path.parent), "open")
    return {"opened": True}


def open_file(token):
    path = saved_path(token)
    if os.name != "nt":
        raise Problem("Opening files is only available on Windows.")
    # Opens with the Windows default program; the path also comes from the receipt.
    os.startfile(str(path), "open")
    return {"opened": True}


def folder_setting(file):
    return file.read_text(encoding="utf-8-sig").strip().strip('"') if file.is_file() else ""


PICKER_TITLE = "ClipSaver: where to save videos"


def picker_title(req):
    """The extension sends the dialog title in the interface language; anything odd falls back to English."""
    title = req.get("title")
    if isinstance(title, str) and 0 < len(title) <= 120 and not any(ord(c) < 32 for c in title):
        return title
    return PICKER_TITLE


def choose_folder_windows(start, title):
    """Folder picker through PowerShell, for the installer's portable Python (which has no tkinter)."""
    script = ("Add-Type -AssemblyName System.Windows.Forms;"
              "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
              "$d=New-Object System.Windows.Forms.FolderBrowserDialog;"
              "$d.Description=$env:CLIPSAVER_TITLE;"
              "$d.ShowNewFolderButton=$true;"
              "$d.SelectedPath=$env:CLIPSAVER_FOLDER;"
              "$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false};"
              "if($d.ShowDialog($f) -eq 'OK'){[Console]::Out.Write($d.SelectedPath)};$f.Dispose()")
    env = dict(os.environ, CLIPSAVER_FOLDER=str(start) if start.is_dir() else str(Path.home()), CLIPSAVER_TITLE=title)
    try:
        out = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass",
                              "-Command", script], capture_output=True, env=env, timeout=900, creationflags=FLAGS)
    except (OSError, subprocess.TimeoutExpired):
        raise Problem("Could not open the folder picker. Type the path in the field.") from None
    return out.stdout.decode("utf-8", "replace").strip()


def choose_folder(start, title=PICKER_TITLE):
    """Windows folder picker, always on top of Chrome."""
    try:
        import tkinter
        from tkinter import filedialog
    except ImportError:
        if os.name == "nt":
            return choose_folder_windows(start, title)
        raise Problem("This Python has no folder picker. Type the path in the field.") from None
    root = tkinter.Tk()
    try:
        root.withdraw()
        root.attributes("-topmost", True)
        root.update()
        picked = filedialog.askdirectory(parent=root, initialdir=str(start) if start.is_dir() else str(Path.home()),
                                         title=title, mustexist=False)
    finally:
        root.destroy()
    return picked or ""


def folder(req):
    file = ROOT / "download-folder.txt"
    current = destination()
    value = req.get("set")
    if req.get("pick") is True:
        value = choose_folder(current, picker_title(req))
        if not value:
            return {"folder": str(current), "changed": False}
    if value is None:
        return {"folder": str(current), "changed": False, "custom": bool(folder_setting(file))}
    if not isinstance(value, str) or len(value) > 1024 or any(ord(c) < 32 for c in value):
        raise Problem("Invalid folder path.")
    value = value.strip().strip('"')
    if not value:
        # An empty field goes back to the default: Downloads\Videos.
        file.unlink(missing_ok=True)
        return {"folder": str(destination()), "changed": True, "custom": False}
    path = Path(os.path.expandvars(value)).expanduser()
    if not path.is_absolute() or (os.name == "nt" and not path.drive):
        raise Problem("Use a full path, for example C:\\Users\\you\\Videos.")
    path.mkdir(parents=True, exist_ok=True)
    probe = path / (".clipsaver-" + uuid.uuid4().hex[:8])
    try:
        probe.write_bytes(b"")
    except OSError:
        raise Problem("Windows does not allow writing to this folder.") from None
    finally:
        probe.unlink(missing_ok=True)
    file.write_text(str(path), encoding="utf-8")
    return {"folder": str(path), "changed": True, "custom": True}


IMAGE_TYPES = {"image/jpeg": ".jpg", "image/jpg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}


def fetch_poster(address, referer, work):
    url = checked_url(address)
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"}
    if referer:
        headers["Referer"] = checked_url(referer)
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=20) as reply:
        kind = (reply.headers.get_content_type() or "").lower()
        if kind not in IMAGE_TYPES:
            raise Problem("The given thumbnail is not an image.")
        data = reply.read(15 * 1024 * 1024 + 1)
    if not data or len(data) > 15 * 1024 * 1024:
        raise Problem("The thumbnail is too large.")
    target = work / ("thumb" + IMAGE_TYPES[kind])
    target.write_bytes(data)
    return target


def thumb(req):
    """Saves the video thumbnail next to the downloads."""
    dest = destination()
    dest.mkdir(exist_ok=True, parents=True)
    yt, ffmpeg = binaries()
    title = req.get("title") if isinstance(req.get("title"), str) else ""
    with tempfile.TemporaryDirectory(prefix=".yt-thumb-", dir=dest) as tmp:
        work = Path(tmp)
        found = None
        try:
            with common_args(req) as (args, url):
                extra = ["--convert-thumbnails", "jpg", "--ffmpeg-location", str(Path(ffmpeg).parent)] if ffmpeg else []
                subprocess.run(yt + args + selected_item(req) + ["--skip-download", "--write-thumbnail", "--no-simulate",
                               "--print-to-file", "%(title)s", "title.txt", "-o", "thumb.%(ext)s"] + extra + ["--", url],
                               cwd=work, capture_output=True, timeout=60, creationflags=FLAGS)
            titled = work / "title.txt"
            if not title and titled.is_file() and titled.stat().st_size:
                title = titled.read_text(encoding="utf-8-sig").strip().splitlines()[0]
            found = next((f for f in sorted(work.glob("thumb.*")) if f.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp")
                          and f.stat().st_size), None)
        except (Problem, OSError, subprocess.TimeoutExpired):
            found = None
        if not found and req.get("poster"):
            try:
                found = fetch_poster(req.get("poster"), req.get("referer"), work)
            except (OSError, ValueError) as exc:
                raise Problem("Could not download the thumbnail: " + str(exc)[:160]) from None
        if not found:
            raise Problem("This video has no thumbnail.")
        extension = ".jpg" if found.suffix.lower() == ".jpeg" else found.suffix.lower()
        path = publish(found, dest, clean_name(title or "Video thumbnail") + " [thumbnail]", extension)
    file = {"name": path.name, "folder": str(dest)}
    try:
        file["receipt"] = remember_output(path)
    except OSError:
        pass
    return file


def tools_info():
    yt, ffmpeg = binaries()
    version = subprocess.run(yt + ["--ignore-config", "--version"], capture_output=True, timeout=12, creationflags=FLAGS)
    return {"api": API, "bridge": bridge_version(), "version": version.stdout.decode("utf-8", "replace").strip()[:80], "yt": yt[0],
            "ffmpeg": ffmpeg or "Not found", "js": tool("deno") or "Not found", "folder": str(destination()),
            "custom": bool(folder_setting(ROOT / "download-folder.txt"))}


def migrate_installation(reg, launcher):
    # Only registrations of this same extension and this same install folder.
    hosts_key = REGISTRY.rsplit("\\", 1)[0]
    for old in HOST.glob("*.json"):
        if old.stem == APP or not re.fullmatch(r"[a-z0-9_]+(?:\.[a-z0-9_]+)+", old.stem):
            continue
        try:
            prior = json.loads(old.read_text(encoding="utf-8-sig"))
            named = prior.get("path")
            prior_launcher = HOST / named if isinstance(named, str) and named else None
            if (prior.get("name") != old.stem or prior.get("allowed_origins") != [ORIGIN] or prior_launcher is None
                    or prior_launcher.suffix.lower() != ".cmd" or prior_launcher.resolve().parent != HOST):
                continue
            key_name = hosts_key + "\\" + old.stem
            with reg.OpenKey(reg.HKEY_CURRENT_USER, key_name, 0, reg.KEY_READ | reg.KEY_WOW64_32KEY) as key:
                registered = Path(reg.QueryValueEx(key, "")[0])
            if registered.resolve() != old.resolve():
                continue
            reg.DeleteKeyEx(reg.HKEY_CURRENT_USER, key_name, reg.KEY_WOW64_32KEY)
            for browser in OTHER_BROWSERS:
                try:
                    reg.DeleteKeyEx(reg.HKEY_CURRENT_USER, browser + r"\NativeMessagingHosts" + "\\" + old.stem, reg.KEY_WOW64_32KEY)
                except FileNotFoundError:
                    continue
            old.unlink()
            if prior_launcher.resolve() != launcher.resolve():
                prior_launcher.unlink(missing_ok=True)
        except (OSError, ValueError, TypeError):
            continue


def install():
    if os.name != "nt":
        raise Problem("This installer is for Windows.")
    import winreg
    manifest = json.loads((extension_dir() / "manifest.json").read_text(encoding="utf-8-sig"))
    import base64
    hexdigest = hashlib.sha256(base64.b64decode(manifest["key"])).hexdigest()[:32]
    expected = "chrome-extension://" + "".join(chr(ord("a") + int(c, 16)) for c in hexdigest) + "/"
    if expected != ORIGIN:
        raise Problem("The extension key does not match the bridge.")
    launcher = HOST / "start.cmd"
    try:
        # Portable Python from the tools folder: relative path, so the install keeps working if the folder is renamed.
        python = "%~dp0..\\" + str(Path(sys.executable).resolve().relative_to(ROOT.resolve()))
    except ValueError:
        python = sys.executable.replace("%", "%%")
    launcher.write_bytes(('@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul 2>nul\r\n"'
                          + python + '" -I -u "%~dp0bridge.py" %*\r\n').encode("utf-8"))
    path = HOST / (APP + ".json")
    path.write_text(json.dumps({"name": APP, "type": "stdio", "description": "Toolbelt: local bridge (ClipSaver and updates)",
                                "path": launcher.name, "allowed_origins": [ORIGIN]}, ensure_ascii=True), encoding="ascii")
    keys = [REGISTRY]
    for browser in OTHER_BROWSERS:
        try:
            winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CURRENT_USER, browser))
            keys.append(browser + r"\NativeMessagingHosts" + "\\" + APP)
        except OSError:
            continue
    for name in keys:
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, name, 0, winreg.KEY_WRITE | winreg.KEY_WOW64_32KEY) as key:
            winreg.SetValueEx(key, None, 0, winreg.REG_SZ, str(path))
    migrate_installation(winreg, launcher)
    names = {"Google": "Chrome", "Microsoft": "Edge", "BraveSoftware": "Brave", "Chromium": "Chromium"}
    browsers = ", ".join(names[k.split("\\")[1]] for k in keys)
    print("Bridge registered for:", browsers)
    print("Videos go to:", destination())
    try:
        yt, ffmpeg = binaries()
        print("yt-dlp:", yt[0])
        print("FFmpeg:", ffmpeg or "not found")
        print("Deno:", tool("deno") or "not found (YouTube may offer fewer qualities)")
    except Problem as exc:
        print(exc)


def diag(req):
    # Page structure (no cookies or passwords) to fix sites that changed their layout.
    report = req.get("report")
    if not isinstance(report, dict):
        raise Problem("Empty diagnostic report.")
    site = re.sub(r"[^\w.-]+", "-", str(req.get("site") or "page"))[:60].strip("-.") or "page"
    folder = ROOT / "diagnostics"
    folder.mkdir(exist_ok=True)
    name = time.strftime("%Y%m%d-%H%M%S") + "-" + site + ".json"
    (folder / name).write_text(json.dumps(report, ensure_ascii=False, indent=1)[:4_000_000], encoding="utf-8")
    for old in sorted(folder.glob("*.json"))[:-15]:
        try:
            old.unlink()
        except OSError:
            pass
    return {"file": str(folder / name)}


def update(req):
    """Toolbelt self-update (host/updater.py). Loaded by path: the bridge runs with python -I."""
    spec = importlib.util.spec_from_file_location("updater", HOST / "updater.py")
    if spec is None or spec.loader is None:
        raise Problem("The bridge is missing updater.py. Run INSTALL.cmd from the package.")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        return module.run(req)
    except module.UpdateError as exc:
        raise Problem(str(exc)) from None


def respond(req, control):
    op = req.get("op")
    try:
        if op in ("inspect", "download", "playlist", "channel"):
            refresh_downloader()
        if op == "inspect":
            result = inspect(req, control)
        elif op == "download":
            result = download(req, lambda stage, percent, speed="", eta="": send(
                {"event": "progress", "stage": stage, "percent": percent, "speed": speed, "eta": eta}), control)
        elif op == "channel":
            result = channel(req, control)
        elif op == "playlist":
            result = playlist(req, control)
        elif op == "preview":
            result = preview(req)
        elif op == "reveal":
            result = reveal(req.get("receipt"))
        elif op == "open":
            result = open_file(req.get("receipt"))
        elif op == "folder":
            result = folder(req)
        elif op == "thumb":
            result = thumb(req)
        elif op == "tools":
            result = tools_info()
        elif op == "diag":
            result = diag(req)
        elif op == "hub.update":
            result = update(req)
        else:
            raise Problem("Unknown operation.")
        control.check()
        message = {"event": "done", "ok": True, "data": result}
    except subprocess.TimeoutExpired:
        message = {"event": "done", "ok": False, "error": "The site took too long to respond."}
    except (Problem, OSError, ValueError, TypeError) as exc:
        code = "cancelled" if isinstance(exc, Cancelled) else "excluded" if isinstance(exc, Excluded) else "source" if isinstance(exc, SourceProblem) else "error"
        message = {"event": "done", "ok": False, "code": code, "error": str(exc)[:550]}
        if code != "cancelled" and re.search(r"unable to extract|report this issue|nsig extraction failed", str(exc), re.I):
            refresh_downloader(urgent=True)  # The site changed: a newer yt-dlp usually fixes it.
    try:
        send(message)
    except (BrokenPipeError, OSError):
        pass


def main():
    if sys.argv[1:] == ["--install"]:
        try:
            install()
        except (Problem, OSError, ValueError) as exc:
            print("Install failed:", exc, file=sys.stderr)
            return 1
        return 0
    if len(sys.argv) < 2 or sys.argv[1] != ORIGIN:
        return 2
    if os.name == "nt":
        import msvcrt
        for stream in (sys.stdin, sys.stdout):
            msvcrt.setmode(stream.fileno(), os.O_BINARY)
    try:
        req = read_frame(sys.stdin.buffer)
    except (Problem, OSError, ValueError):
        return 2
    ctl = Transfer()
    if req.get("controlled") is True and req.get("op") in {"download", "inspect", "playlist", "channel"}:
        # The same channel that carries progress receives this request's cancellation.
        worker = threading.Thread(target=respond, args=(req, ctl))
        worker.start()
        try:
            while worker.is_alive():
                message = read_frame(sys.stdin.buffer, eof_ok=True)
                if message is None or message.get("op") == "cancel":
                    ctl.cancel()
                    break
        except (Problem, OSError, ValueError):
            ctl.cancel()
        worker.join()
    else:
        respond(req, ctl)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

