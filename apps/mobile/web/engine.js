// Starts the unmodified server code (server/app.js) inside a web page.
// scripts/build-mobile.mjs points its node: imports at ./shim and swaps
// server/store.js for a localStorage version.

import "./shim/globals.js";
import { files } from "./shim/fs.js";
import { dispatch } from "./shim/http.js";

const HOST = "app.local";
const jar = new Map();

export async function startEngine({ http }) {
  const config = await (await fetch("/config.json")).json();
  files.set("sample-albums.json", await (await fetch("./engine/server/acclaim/sample-albums.json")).text());
  Object.assign(process.env, {
    APP_MODE: "mobile",
    SPOTIFY_CLIENT_ID: config.spotifyClientId,
    SPOTIFY_REDIRECT_URI: "http://127.0.0.1:43117/callback",
    ACCLAIM_CONTACT: config.acclaimContact
  });
  const pageFetch = window.fetch.bind(window);
  window.fetch = (url, options) => /^https?:/.test(String(url)) && new URL(url).host !== location.host
    ? nativeFetch(http, String(url), options)
    : pageFetch(url, options);
  await import("./server/app.js");
  return { request, navigate };
}

async function nativeFetch(http, url, { method = "GET", headers = {}, body = null, signal } = {}) {
  signal?.throwIfAborted();
  const aborted = new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const reply = await Promise.race([
    http({ url, method, headers, body: body === null || body === undefined ? null : String(body) }),
    aborted
  ]);
  if (!reply.status) throw new TypeError(`network request failed: ${reply.error || "unknown"}`);
  const empty = reply.status === 204 || reply.status === 304;
  return new Response(empty ? null : reply.body, { status: reply.status, headers: reply.headers });
}

// What the pages use instead of fetch.
async function request(path, { method = "GET", body = "" } = {}) {
  const reply = await send(path, method, body);
  return new Response(reply.body, { status: reply.status, headers: { "Content-Type": reply.headers["content-type"] || "" } });
}

// Opens a server address that answers with a redirect; returns where to go.
async function navigate(path) {
  const reply = await send(path, "GET", "");
  return reply.headers.location || "/index.html";
}

async function send(path, method, body) {
  const reply = await dispatch({
    method,
    url: path,
    headers: { host: HOST, origin: `https://${HOST}`, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") },
    body
  });
  for (const cookie of reply.cookies) {
    const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  return reply;
}
