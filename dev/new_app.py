#!/usr/bin/env python3
"""Create the skeleton of a new Toolbelt app, ready to edit.

    python dev/new_app.py notes "Notes" --description "Keep notes for each site." --tagline "Notes for any site"
    python dev/new_app.py notes "Notes" --page        # also add a page script (runs on web pages)

It creates package/extension/apps/<id>/ with a popup, a background script, the Portuguese
dictionary, icons in the app's accent color (and page.js with --page), and adds the app's
entry to package/extension/core/apps.js, turned off by default. Nothing else is touched.

Pure standard library, Python 3.8+. See CONTRIBUTING.md for the whole flow.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXTENSION = ROOT / "package" / "extension"
APPS_JS = EXTENSION / "core" / "apps.js"


# ------------------------------------------------------------------------------ icons

def write_png(path, size, accent):
    """A rounded square in the accent color with a white dot: a placeholder icon to replace."""
    r, g, b = (int(accent[i:i + 2], 16) for i in (1, 3, 5))
    half, rad, dot = size / 2, size * 0.22, size * 0.17
    n = 4  # 4x4 samples per pixel for smooth edges
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            inside = white = 0
            for sy in range(n):
                for sx in range(n):
                    px, py = x + (sx + .5) / n, y + (sy + .5) / n
                    qx, qy = max(abs(px - half) - (half - rad), 0), max(abs(py - half) - (half - rad), 0)
                    if qx * qx + qy * qy <= rad * rad:
                        inside += 1
                        if (px - half) ** 2 + (py - half) ** 2 <= dot * dot:
                            white += 1
            a, w = inside / (n * n), (white / inside if inside else 0)
            rows += bytes((round(r + (255 - r) * w), round(g + (255 - g) * w), round(b + (255 - b) * w), round(255 * a)))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


# -------------------------------------------------------------------------- templates

POPUP_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>{name_html}</title>
<link rel="stylesheet" href="popup.css">
</head>
<body>
<header class="top">
  <img src="icon-32.png" width="26" height="26" alt="">
  <div class="brand"><strong translate="no">{name_html}</strong><span>{tagline_html}</span></div>
</header>

<main>
  <section class="card">
    <p>Replace this card with your app.</p>
    <button id="hello" class="primary" type="button">Say hello</button>
    <p id="answer" class="muted" aria-live="polite"></p>
  </section>
</main>
<script src="/core/i18n.js"></script>
<script src="/apps/{id}/translations.js"></script>
<script src="popup.js"></script>
<script src="/core/back-button.js"></script>
</body>
</html>
"""

POPUP_CSS = """:root{{
  color-scheme:dark;
  --bg:#15181c;--card:#1e2227;--raise:#262b31;--line:#2c3239;--ink:#eef1f4;--muted:#9ba4af;--bad:#ff9f88;
  --accent:{accent};
}}
*{{box-sizing:border-box}}
[hidden]{{display:none!important}}
html{{background:var(--bg)}}
/* 360 px in the toolbar popup; centered column when opened in a full tab. */
body{{width:360px;margin:0 auto;background:var(--bg);color:var(--ink);font:13px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}}
p{{margin:0}}
button{{font:inherit;color:inherit;cursor:pointer;border:0;background:none;padding:0}}
:focus-visible{{outline:2px solid var(--accent);outline-offset:2px}}

.top{{display:flex;align-items:center;gap:10px;padding:12px 12px 10px 14px;border-bottom:1px solid var(--line)}}
.top img{{border-radius:7px}}
.brand{{flex:1;min-width:0;display:grid;line-height:1.2}}
.brand strong{{font-size:15px;letter-spacing:-.2px}}
.brand span{{font-size:12px;color:var(--muted)}}

main{{padding:14px 12px}}
.card{{display:grid;gap:10px;padding:12px;border-radius:12px;background:var(--card)}}
.primary{{min-height:40px;padding:8px 14px;border-radius:10px;background:var(--accent);color:#101316;font-weight:650}}
.muted{{color:var(--muted);font-size:12.5px}}
"""

POPUP_JS = """// {name} popup page.
HubI18n.watch(document); // translates every text on this page, including text added later

const $ = s => document.querySelector(s);

$("#hello").addEventListener("click", async () => {{
  const r = await chrome.runtime.sendMessage({{op: "{id}.hello"}}).catch(() => null);
  const time = r?.ok ? new Date(r.data.at).toLocaleTimeString(HubI18n.locale()) : "";
  // One text node built from parts: its dictionary key is "The background answered at {{time}}."
  $("#answer").textContent = r?.ok ? "The background answered at " + time + "." : "No answer. Is the app turned on?";
}});
"""

BACKGROUND_JS = """// {name} service worker code. It runs inside Toolbelt's service worker (see dev/README.md,
// "The app's background script"): keep everything inside this function.
(() => {{
  "use strict";
  const APP = "{id}";
  const PAGES = chrome.runtime.getURL("apps/{id}/");

  Hub.register(APP, {{
    enable() {{ /* create this app's alarms or menus here (names start with "{id}-") */ }},
    disable() {{ /* remove everything enable() created */ }}
  }});

  chrome.runtime.onMessage.addListener((m, s, respond) => {{
    if (typeof m?.op !== "string" || !m.op.startsWith(APP + ".")) return;      // another app's message
    if (s.id !== chrome.runtime.id || !String(s.url).startsWith(PAGES)) return; // only this app's own pages
    (async () => {{
      await Hub.ready;
      if (!Hub.isEnabled(APP)) return respond({{ok: false, error: "The app is turned off."}});
      if (m.op === APP + ".hello") return respond({{ok: true, data: {{at: Date.now()}}}});
      respond({{ok: false, error: "Unknown operation."}});
    }})();
    return true; // the answer comes asynchronously
  }});
}})();
"""

PAGE_JS = """// {name} page script. It runs on web pages while the app is on. Delete this file (and the
// "content" entry in core/apps.js) if your app does not need to touch pages.
(() => {{
  "use strict";
  const APP = "{id}";
  if (window.top !== window) return;
  try {{ globalThis.{marker}?.teardown(); }} catch {{}} // a previous copy of this script, after an update

  let host = null;
  function onMessage(m) {{ if (m?.op === "hub.disable" && m.app === APP) teardown(); }}
  function teardown() {{
    host?.remove();
    host = null;
    chrome.runtime.onMessage.removeListener(onMessage);
  }}
  globalThis.{marker} = {{teardown}};
  chrome.runtime.onMessage.addListener(onMessage);

  // Build any UI inside your own shadow root, never in the site's document:
  //   host = document.createElement("div"); host.style.all = "initial";
  //   const root = host.attachShadow({{mode: "closed"}}); HubI18n.watch(root);
  //   document.documentElement.append(host);
}})();
"""

TRANSLATIONS_JS = """// {name} interface in Portuguese (Brazil). English text is the key; see core/i18n.js.
// Add an entry for every English text the app shows. Keep app names untranslated.

HubI18n.add("pt", {{
  // ---------- App card and header (translate these two) ----------
  {description_key}: {description_key},
  {tagline_key}: {tagline_key},

  // ---------- Popup ----------
  "Replace this card with your app.": "Troque este cartão pelo seu app.",
  "Say hello": "Dizer olá",
  "The background answered at {{time}}.": "O app respondeu às {{time}}.",
  "No answer. Is the app turned on?": "Sem resposta. O app está ligado?",
  "The app is turned off.": "O app está desligado.",
  "Unknown operation.": "Operação desconhecida."
}});
"""


def app_entry(app_id, name, description, page):
    q = json.dumps
    lines = [
        "  {",
        f"    id: {q(app_id)},",
        f"    name: {q(name)},",
        f"    description: {q(description)},",
        '    version: "1.0.0",',
        f"    icon: {q(f'apps/{app_id}/icon-128.png')},",
        "    enabledByDefault: false,",
        f"    popup: {q(f'apps/{app_id}/popup.html')},",
        f"    background: {q(f'apps/{app_id}/background.js')},",
        f"    translations: {q(f'apps/{app_id}/translations.js')}" + ("," if page else ""),
    ]
    if page:
        lines += [
            "    content: [{",
            f"      js: [\"core/i18n.js\", {q(f'apps/{app_id}/translations.js')}, {q(f'apps/{app_id}/page.js')}],",
            '      matches: ["https://*/*"],',
            "      excludeMatches: CALL_SITES,",
            '      runAt: "document_idle"',
            "    }]",
        ]
    lines.append("  }")
    return lines


# ------------------------------------------------------------------------------- main

def fail(message):
    print(f"new_app: {message}", file=sys.stderr)
    sys.exit(1)


def main():
    p = argparse.ArgumentParser(description="Create the skeleton of a new Toolbelt app.")
    p.add_argument("id", help="short id: lowercase letters, digits and hyphens (also the folder name)")
    p.add_argument("name", help='display name, for example "Notes"')
    p.add_argument("--description", default="Describe what the app does in one sentence.",
                   help="one sentence shown on the app's card in Manage apps")
    p.add_argument("--tagline", default="What the app is for", help="short line under the name in the popup")
    p.add_argument("--accent", default="#7cc4ff", help="accent color, #rrggbb")
    p.add_argument("--page", action="store_true", help="also add a page script that runs on web pages")
    a = p.parse_args()

    if not re.fullmatch(r"[a-z][a-z0-9-]{1,30}", a.id):
        fail("the id must be 2 to 31 lowercase letters, digits or hyphens, starting with a letter.")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .+-]{0,29}", a.name):
        fail("the name must be up to 30 letters, digits, spaces or . + -")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", a.accent):
        fail("the accent color must look like #7cc4ff.")
    for text in (a.description, a.tagline):
        if len(text) > 160 or any(c in text for c in "<>\"\\"):
            fail("description and tagline: up to 160 characters, without < > \" or \\.")

    folder = EXTENSION / "apps" / a.id
    apps_js = APPS_JS.read_bytes().decode("utf-8")
    if folder.exists() or re.search(rf'\bid:\s*"{re.escape(a.id)}"', apps_js):
        fail(f'an app with the id "{a.id}" already exists.')

    newline = "\r\n" if "\r\n" in apps_js else "\n"
    end = apps_js.rstrip().rfind("]);")
    last = apps_js.rfind("}", 0, end)
    if end < 0 or last < 0:
        fail("could not find the end of the app list in core/apps.js.")

    folder.mkdir(parents=True)
    values = dict(id=a.id, name=a.name, name_html=html.escape(a.name), tagline_html=html.escape(a.tagline),
                  accent=a.accent.lower(), marker="__" + re.sub(r"\W", "_", a.id),
                  description_key=json.dumps(a.description, ensure_ascii=False),
                  tagline_key=json.dumps(a.tagline, ensure_ascii=False))
    files = {"popup.html": POPUP_HTML, "popup.css": POPUP_CSS, "popup.js": POPUP_JS,
             "background.js": BACKGROUND_JS, "translations.js": TRANSLATIONS_JS}
    if a.page:
        files["page.js"] = PAGE_JS
    for name, template in files.items():
        (folder / name).write_bytes(template.format(**values).replace("\n", newline).encode("utf-8"))
    for size in (16, 32, 48, 128):
        write_png(folder / f"icon-{size}.png", size, a.accent)

    entry = newline.join(app_entry(a.id, a.name, a.description, a.page))
    apps_js = apps_js[:last + 1] + "," + newline + entry + apps_js[last + 1:]
    APPS_JS.write_bytes(apps_js.encode("utf-8"))

    rel = folder.relative_to(ROOT).as_posix()
    print(f"Created {rel}/ ({', '.join(sorted(files))}, icons) and added \"{a.id}\" to core/apps.js.")
    print("Next:")
    print(f"  1. Load package/extension unpacked in a test Chrome profile and turn {a.name} on in Manage apps.")
    print(f"  2. Build your app in {rel}/ and translate every new text in translations.js.")
    print("  3. Run: python dev/security_check.py --base origin/main")
    print("  4. Commit, push your branch and open a pull request (see CONTRIBUTING.md).")


if __name__ == "__main__":
    main()
