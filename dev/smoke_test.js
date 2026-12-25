// Smoke test: loads Toolbelt in Chromium, turns every app on, opens every app page and a few test sites,
// and fails when any extension page, the service worker or the problem log reports a script error.
//
// CI (.github/workflows/smoke-test.yml) runs it on every pull request. To run it here:
//   npm install --no-save --no-package-lock --prefix <folder> playwright-core
//   node <folder>/node_modules/playwright-core/cli.js install chromium
//   set NODE_PATH=<folder>\node_modules   (PowerShell: $env:NODE_PATH = "<folder>\node_modules")
//   node dev/smoke_test.js package/extension
// Options (environment): HEADED=1 shows the browser; CHROME=<path> uses another Chromium build.
//
// No test touches the internet: every site below is answered locally. The local bridge (native messaging)
// is never available here, so the test also checks that every app copes without it.
"use strict";
const { chromium } = require("playwright-core");
const path = require("path"), fs = require("fs"), os = require("os");

const EXT = path.resolve(process.argv[2] || path.join(__dirname, "..", "package", "extension"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Expected without the bridge, or caused by the test pages themselves.
const EXPECTED = [
  /native messaging host/i, /native host has exited/i, /local bridge/i, /run INSTALL\.cmd/i,
  /Failed to load resource/i, /net::ERR_/i,
];
const problems = [];
const add = (where, text) => { if (!EXPECTED.some(rx => rx.test(text))) problems.push(`[${where}] ${text}`); };
const short = url => url.replace(/^chrome-extension:\/\/[a-p]{32}/, "");

const page = title => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Test laptop","offers":{"@type":"Offer","price":"3999.90","priceCurrency":"BRL"}}</script>
</head><body><article><h1>${title}</h1>${"<p>Test text long enough for a page summary and for reading time. Price R$ 3.999,90 until 20/01/2027.</p>".repeat(30)}
<video src="https://cdn.test-video.example/clip.mp4" controls width="640" height="360"></video>
<a href="https://shop.test.example/item?utm_source=x&fbclid=y">link</a></article></body></html>`;
const SITES = ["https://shop.test.example/product/laptop", "https://news.test.example/article", "https://www.youtube.com/@testchannel"];

(async () => {
  if (!fs.existsSync(path.join(EXT, "manifest.json"))) throw Error("No manifest.json in " + EXT);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "toolbelt-smoke-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: "chromium"}),
    headless: !process.env.HEADED, locale: "en-US",
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  // Everything off the extension is answered here; nothing reaches the network.
  await ctx.route(/^https?:\/\//, route => {
    const url = route.request().url();
    if (route.request().resourceType() === "document") return route.fulfill({status: 200, contentType: "text/html; charset=utf-8", body: page(new URL(url).hostname)});
    return route.fulfill({status: 404, body: ""});
  });
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", {timeout: 20000});
  const id = new URL(sw.url()).host;
  const watchWorker = w => w.on("console", m => { if (m.type() === "error") add("service worker", m.text()); });
  watchWorker(sw);
  ctx.on("serviceworker", w => { sw = w; watchWorker(w); });
  ctx.on("page", p => {
    p.on("pageerror", e => add("page error " + short(p.url()), e.message));
    p.on("console", m => { if (m.type() === "error" && p.url().startsWith("chrome-extension://")) add("console " + short(p.url()), m.text()); });
  });

  const home = await ctx.newPage();
  await home.goto(`chrome-extension://${id}/core/home.html?grid`);
  const apps = await home.evaluate(async () => {
    const st = await chrome.runtime.sendMessage({op: "hub.state"});
    for (const a of st.data.apps) if (!a.enabled) {
      const r = await chrome.runtime.sendMessage({op: "hub.setEnabled", id: a.id, enabled: true});
      if (!r.ok) console.error("could not turn on " + a.id + ": " + r.error);
    }
    return st.data.apps.map(a => ({id: a.id, pages: [a.popup, a.panel].filter(Boolean)}));
  });
  console.log("Apps: " + apps.map(a => a.id).join(", "));
  await home.reload(); await sleep(1000);

  const site = await ctx.newPage();
  for (const url of SITES) {
    await site.goto(url); await sleep(2500);
    for (let i = 0; i < 4; i++) { await site.mouse.wheel(0, 500); await sleep(250); }
  }
  const pages = ["core/home.html?grid", "core/home.html?view=manage", ...apps.flatMap(a => a.pages)];
  for (const p of pages) {
    const tab = await ctx.newPage();
    await tab.goto(`chrome-extension://${id}/${p}`).catch(e => add("open " + p, e.message));
    await sleep(2000);
    const text = await tab.evaluate(() => document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 80)).catch(() => "");
    if (!text) add("empty page", p);
    console.log(`  ${p}: ${text}`);
    await tab.close();
  }
  await sleep(1500);
  // The problem log catches errors the console listeners above cannot see (for example in other frames).
  const log = await home.evaluate(async () => (await chrome.storage.local.get("hub/log"))["hub/log"] || []).catch(() => []);
  for (const e of log) if (e.level !== "shown") add("problem log " + (e.app || ""), e.msg);
  await ctx.close();
  fs.rmSync(profile, {recursive: true, force: true});

  const unique = [...new Set(problems)];
  if (unique.length) {
    console.error(`\nSmoke test failed: ${unique.length} problem(s).\n` + unique.join("\n"));
    process.exit(1);
  }
  console.log(`\nSmoke test passed: ${pages.length} pages, ${SITES.length} sites, no script errors.`);
})().catch(e => { console.error(e); process.exit(1); });
