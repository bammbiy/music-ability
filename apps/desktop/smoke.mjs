// Starts the packed app and checks that its built-in server answers, which
// only happens when Electron, the packed files and SQLite all work.

import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const out = new URL("out/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const command = {
  win32: () => [join(out, "win-unpacked/Music Ability.exe")],
  darwin: () => [join(out, readdirSync(out).find((name) => name.startsWith("mac")), "Music Ability.app/Contents/MacOS/Music Ability")],
  linux: () => ["xvfb-run", "-a", join(out, "linux-unpacked/music-ability-desktop"), "--no-sandbox"]
}[process.platform]();
if (process.platform !== "linux" && !existsSync(command[0])) throw new Error(`missing ${command[0]}`);

let output = "";
const app = spawn(command[0], command.slice(1), { stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
app.stdout.on("data", (chunk) => { output += chunk; });
app.stderr.on("data", (chunk) => { output += chunk; });
app.on("error", (error) => { output += error; });

let score = null;
for (let attempt = 0; attempt < 90 && score === null; attempt += 1) {
  await sleep(500);
  const response = await fetch("http://127.0.0.1:43117/api/analysis?demo=1").catch(() => null);
  if (response?.ok) score = (await response.json()).score;
}
if (process.platform === "win32") spawn("taskkill", ["/pid", String(app.pid), "/T", "/F"]);
else process.kill(-app.pid, "SIGTERM");

if (Number.isInteger(score)) {
  console.log(`::notice::desktop ${process.platform} demo score ${score}`);
  process.exit(0);
}
console.log(`::error::desktop ${process.platform} did not answer: ${output.slice(-500).replaceAll("\n", " ")}`);
process.exit(1);
