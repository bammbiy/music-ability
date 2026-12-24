// Runs node --check on every JavaScript file of the project.

import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = globSync(["{server,public,scripts,tests}/**/*.{js,mjs}", "apps/desktop/*.mjs", "apps/mobile/web/**/*.js"], { cwd: root });
const broken = files.filter((file) => spawnSync(process.execPath, ["--check", file], { cwd: root, stdio: "inherit" }).status !== 0);

console.log(`${files.length} files checked, ${broken.length} with syntax errors`);
if (broken.length) process.exit(1);
