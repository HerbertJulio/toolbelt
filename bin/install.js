#!/usr/bin/env node
// Installs Toolbelt on Windows from npm:
//
//   npx github:HerbertJulio/toolbelt          (no clone needed)
//   npm run setup                             (inside a clone of the repository)
//
// Runs install.ps1 from the repository root, which downloads the latest Toolbelt-Setup.zip, checks its
// SHA-256 and starts the regular installer. Options: --no-browser, --no-update, --destination <folder>.
"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const USAGE = "Usage: toolbelt [--no-browser] [--no-update] [--destination <folder>]";

if (process.platform !== "win32") {
  console.error("Toolbelt installs on Windows only (64-bit, with Chrome, Edge or Brave).");
  process.exit(1);
}

// PowerShell single-quoted string: only the quote itself needs escaping.
const quote = (text) => "'" + String(text).replace(/'/g, "''") + "'";

function folder(text) {
  if (/["<>|?*]/.test(text)) { console.error(`Not a valid folder: ${text}`); process.exit(1); }
  return quote(text);
}

const options = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--no-browser") options.push("-NoBrowser");
  else if (arg === "--no-update") options.push("-NoUpdate");
  else if (arg === "--destination" && args[i + 1]) options.push("-Destination", folder(args[++i]));
  else if (arg.startsWith("--destination=")) options.push("-Destination", folder(arg.slice("--destination=".length)));
  else if (arg === "--help" || arg === "-h") { console.log(USAGE); process.exit(0); }
  else { console.error(`Unknown option: ${arg}\n${USAGE}`); process.exit(1); }
}

const script = path.join(__dirname, "..", "install.ps1");
if (!fs.existsSync(script)) {
  console.error(`Missing ${script}.`);
  process.exit(1);
}

// The script is read as UTF-8 here, not by "powershell -File", which reads a file without a BOM in the
// ANSI code page and garbles the Portuguese messages. Not -EncodedCommand either: with output redirected,
// it prints the messages as CLIXML. The command holds no double quotes (paths cannot), so it passes as is.
const command = `& ([scriptblock]::Create([IO.File]::ReadAllText(${quote(script)}, [Text.Encoding]::UTF8))) ${options.join(" ")}`;
const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

const result = spawnSync(powershell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { stdio: "inherit" });
if (result.error) {
  console.error(`Could not start PowerShell: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
