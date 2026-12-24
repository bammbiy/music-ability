// Puts together the files the Android and iOS apps carry: the web pages, the
// server code with its node: imports pointed at small stand-ins, and the page
// that runs both. No bundler; the result in apps/mobile/dist is readable.

import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const web = join(root, "apps/mobile/web");
const dist = join(root, "apps/mobile/dist");
const engine = join(dist, "engine");

const MUSICKIT_TAG = /\s*<script src="https:\/\/js-cdn\.music\.apple\.com[^>]*><\/script>/;
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join("; ");
const SHIMS = {
  "node:http": "shim/http.js",
  "node:fs": "shim/fs.js",
  "node:fs/promises": "shim/fs.js",
  "node:crypto": "shim/crypto.js",
  "node:path": "shim/path.js",
  "node:url": "shim/path.js"
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(engine, { recursive: true });
cpSync(join(root, "public"), dist, { recursive: true });
for (const file of ["app.html", "host.css", "host.js"]) cpSync(join(web, file), join(dist, file));
cpSync(join(root, "apps/config.json"), join(dist, "config.json"));
cpSync(join(root, "server"), join(engine, "server"), { recursive: true });
cpSync(join(web, "shim"), join(engine, "shim"), { recursive: true });
cpSync(join(web, "engine.js"), join(engine, "engine.js"));
cpSync(join(web, "store.js"), join(engine, "server/store.js"));
// The weight learning tool runs only on a server.
rmSync(join(engine, "server/scoring/learning.js"), { force: true });

for (const file of readdirSync(join(engine, "server"), { recursive: true })) {
  if (!file.endsWith(".js")) continue;
  const path = join(engine, "server", file);
  const up = "../".repeat(file.split(/[\\/]/).length);
  const code = readFileSync(path, "utf8").replace(/(from\s+)"(node:[^"]+)"/g, (match, from, name) => {
    if (!SHIMS[name]) throw new Error(`${file} imports ${name}, which has no stand-in for the phone apps`);
    return `${from}"${up}${SHIMS[name]}"`;
  });
  writeFileSync(path, code);
}

for (const file of readdirSync(dist)) {
  if (!file.endsWith(".html")) continue;
  const path = join(dist, file);
  const html = readFileSync(path, "utf8")
    .replace(MUSICKIT_TAG, "")
    .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n    <meta http-equiv="Content-Security-Policy" content="${CSP}">`);
  if (/https?:\/\/js-cdn/.test(html)) throw new Error(`${file} still loads an outside script`);
  writeFileSync(path, html);
}

console.log(`Phone app files are in ${dist}`);
