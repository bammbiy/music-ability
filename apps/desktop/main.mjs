// Music Ability for Windows, macOS and Linux. Starts the normal server
// (server/app.js) on this computer only and shows its pages in a window.
// Data stays in the app's own folder.

import { app, BrowserWindow, dialog, Menu, session, shell } from "electron";
import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Fixed, because Spotify only returns to an address registered beforehand.
const PORT = 43117;
const BASE = `http://127.0.0.1:${PORT}`;
const here = fileURLToPath(new URL(".", import.meta.url));
const serverRoot = app.isPackaged ? join(process.resourcesPath, "app") : join(here, "../..");
const configFile = app.isPackaged ? join(process.resourcesPath, "config.json") : join(here, "../config.json");

let window = null;
let server = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", focusWindow);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    quitting = true;
    if (server?.connected) server.disconnect();
  });
  app.whenReady().then(start);
}

async function start() {
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) => done(false));
  try {
    await startServer();
  } catch (error) {
    dialog.showErrorBox("Music Ability를 시작하지 못했어요", `다른 프로그램이 ${PORT}번 포트를 쓰고 있을 수 있어요. 그 프로그램을 끄거나 컴퓨터를 다시 시작한 뒤 열어 주세요.\n\n${error.message}`);
    app.quit();
    return;
  }
  openWindow();
}

function startServer() {
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  // The app must not pick up settings meant for a web server on this computer.
  const { SPOTIFY_REDIRECT_URI, SPOTIFY_ACCOUNTS_URL, SPOTIFY_API_URL, NODE_ENV, ...env } = process.env;
  server = fork(join(serverRoot, "server/app.js"), [], {
    cwd: app.getPath("userData"),
    env: {
      ...env,
      APP_MODE: "desktop",
      HOST: "127.0.0.1",
      PORT: String(PORT),
      SPOTIFY_REDIRECT_URI: `${BASE}/callback`,
      SPOTIFY_CLIENT_ID: config.spotifyClientId,
      ACCLAIM_CONTACT: config.acclaimContact,
      DATABASE_PATH: join(app.getPath("userData"), "music-ability.sqlite")
    },
    stdio: ["ignore", "inherit", "pipe", "ipc"]
  });
  let errors = "";
  server.stderr.on("data", (chunk) => {
    errors = (errors + chunk).slice(-600);
    process.stderr.write(chunk);
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.on("message", (message) => {
      if (message.type === "ready") resolve();
      if (message.type === "spotify-callback") finishLogin(message.search);
    });
    server.on("exit", (code) => {
      reject(new Error(errors || `exit ${code}`));
      if (!window || quitting) return;
      dialog.showErrorBox("Music Ability가 멈췄어요", "앱을 닫을게요. 다시 열어 주세요.");
      app.quit();
    });
  });
}

function openWindow() {
  window = new BrowserWindow({
    width: 1200,
    height: 860,
    minWidth: 390,
    minHeight: 560,
    backgroundColor: "#eceef1",
    title: "Music Ability",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  window.on("closed", () => { window = null; });

  // The window shows only this app. Spotify's login and every outside link
  // open in the person's own browser.
  const contents = window.webContents;
  const keepInside = (event) => {
    if (isOwnPage(event.url)) return;
    event.preventDefault();
    openOutside(event.url);
  };
  contents.on("will-navigate", keepInside);
  contents.on("will-redirect", keepInside);
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  window.loadURL(BASE);
}

function isOwnPage(url) {
  return new URL(url).origin === BASE;
}

function openOutside(url) {
  if (/^https?:$/.test(new URL(url).protocol)) shell.openExternal(url);
}

// Spotify answered in the browser. The window holds the login session, so it
// finishes the login (the server checks the state value there).
function finishLogin(search) {
  if (!window) return;
  const params = new URLSearchParams(search);
  params.set("app", "1");
  window.loadURL(`${BASE}/callback?${params}`);
  focusWindow();
}

function focusWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}
