// End-to-end test of the real server against a local fake Spotify:
// login -> analysis -> consent -> album ratings -> logout/login -> disconnect.
// Acclaim collection is turned off so no external network is used.

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// ---- Fake Spotify -------------------------------------------------------

const fake = { refreshes: 0, tokenRequests: 0 };

const artists = [
  { id: "ar1", name: "Radiohead", genres: ["alternative rock", "art rock"], popularity: 80, images: [] },
  { id: "ar2", name: "IU", genres: ["k-pop", "korean ballad"], popularity: 78, images: [] },
  { id: "ar3", name: "Hyukoh", genres: ["korean indie"], popularity: 55, images: [] }
];
const track = (id, name, artist, album, date, popularity) => ({
  id, name, popularity, duration_ms: 200000,
  artists: [{ id: artist.id, name: artist.name }],
  album: { name: album, release_date: date, images: [] }
});
const tracks = [
  track("t1", "Paranoid Android", artists[0], "OK Computer", "1997-05-21", 75),
  track("t2", "Palette", artists[1], "Palette", "2017-04-21", 70),
  track("t3", "Wi Ing Wi Ing", artists[2], "22", "2014-09-18", 50),
  track("t4", "Karma Police", artists[0], "OK Computer", "1997-05-21", 74)
];

const appleSongs = [
  { id: "a1", type: "songs", attributes: { name: "Bad Guy", artistName: "Billie Eilish", albumName: "When We All Fall Asleep, Where Do We Go?", genreNames: ["Alternative"], releaseDate: "2019-03-29" } },
  { id: "a2", type: "songs", attributes: { name: "Hype Boy", artistName: "NewJeans", albumName: "New Jeans", genreNames: ["K-Pop"], releaseDate: "2022-08-01" } }
];

// Also serves the Apple Music "recently played" endpoint.
function startFakeSpotify() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://fake");
    const send = (body, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let body = "";
    for await (const chunk of req) body += chunk;

    if (url.pathname === "/v1/me/recent/played/tracks") {
      if (req.headers.authorization !== "Bearer apple-developer" || !req.headers["music-user-token"]) return send({ errors: [] }, 403);
      return send({ data: appleSongs });
    }

    if (url.pathname === "/api/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "refresh_token") {
        fake.refreshes += 1;
        return send({ access_token: `${form.get("refresh_token")}-refreshed`, expires_in: 3600 });
      }
      fake.tokenRequests += 1;
      // The code names the user; "short" codes get tokens that are about to expire.
      const code = form.get("code");
      return send({ access_token: `token-${code}`, refresh_token: `refresh-${code}`, expires_in: code.startsWith("short") ? 30 : 3600 });
    }

    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer token-") && !auth.startsWith("Bearer refresh-")) return send({ error: "unauthorized" }, 401);
    const user = auth.replace(/^Bearer (token|refresh)-/, "").replace(/-refreshed$/, "").replace(/^short-/, "");

    if (url.pathname === "/v1/me") return send({ id: user, display_name: user, email: `${user}@example.com` });
    // "newapi" sees Spotify as it is for small apps since February 2026: no
    // popularity, no batch artist lookup, and here no genres either.
    if (user === "newapi") {
      const strip = ({ popularity, genres, ...rest }) => rest;
      if (url.pathname === "/v1/me/top/artists") return send({ items: artists.map(strip) });
      if (url.pathname === "/v1/me/top/tracks") return send({ items: tracks.map(strip) });
      return send({ error: "forbidden" }, 403);
    }
    // "noperiods" gets errors for everything but the main six months.
    const range = url.searchParams.get("time_range");
    if (user === "noperiods" && range && range !== "medium_term") return send({ error: "server" }, 500);
    if (user === "trendy" && url.pathname === "/v1/me/top/tracks") {
      const order = { long_term: [0, 0, 0, 0, 1], medium_term: [0, 1, 0, 1, 2], short_term: [1, 1, 1, 1, 0] }[range];
      return send({ items: order.map((artist, index) => track(`${range}${index}`, `Song ${index}`, artists[artist], `Album ${range}`, "2020-01-01", 60)) });
    }
    if (url.pathname === "/v1/me/top/artists") return send({ items: artists });
    if (url.pathname === "/v1/me/top/tracks") return send({ items: tracks });
    if (url.pathname === "/v1/artists") return send({ artists });
    return send({ error: "not_found" }, 404);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// ---- App under test -----------------------------------------------------

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const dir = mkdtempSync(join(tmpdir(), "music-ability-flow-"));
let spotify;
let app;
let base;

test.before(async () => {
  spotify = await startFakeSpotify();
  const spotifyUrl = `http://127.0.0.1:${spotify.address().port}`;
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, ["server/app.js"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      SPOTIFY_CLIENT_ID: "client",
      SPOTIFY_CLIENT_SECRET: "secret",
      SPOTIFY_REDIRECT_URI: `${base}/callback`,
      SPOTIFY_ACCOUNTS_URL: spotifyUrl,
      SPOTIFY_API_URL: spotifyUrl,
      APPLE_API_URL: spotifyUrl,
      APPLE_MUSICKIT_DEVELOPER_TOKEN: "apple-developer",
      SESSION_SECRET: "x".repeat(40),
      DATABASE_PATH: join(dir, "flow.sqlite"),
      ACCLAIM_ENABLED: "0",
      NODE_ENV: "test"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  app.stdout.on("data", (chunk) => { output += chunk; });
  app.stderr.on("data", (chunk) => { output += chunk; });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/status`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`app did not start:\n${output}`);
});

test.after(async () => {
  app?.kill();
  await new Promise((resolve) => spotify?.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

// A tiny browser: a cookie jar, Origin on POSTs, no automatic redirects.
// `cookie` reads and replaces the session cookie only.
function browser() {
  const jar = new Map();
  return {
    jar,
    get cookie() { return jar.has("ma_session") ? `ma_session=${jar.get("ma_session")}` : ""; },
    set cookie(value) {
      if (value) jar.set("ma_session", value.replace(/^ma_session=/, ""));
      else jar.delete("ma_session");
    },
    async request(path, { method = "GET", json } = {}) {
      const response = await fetch(`${base}${path}`, {
        method,
        redirect: "manual",
        headers: {
          ...(jar.size ? { Cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") } : {}),
          ...(method === "POST" ? { Origin: base } : {}),
          ...(json !== undefined ? { "Content-Type": "application/json" } : {})
        },
        body: json !== undefined ? JSON.stringify(json) : undefined
      });
      for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(";");
        const [name, value] = pair.split("=");
        if (!value || attributes.some((attribute) => attribute.trim() === "Max-Age=0")) jar.delete(name.trim());
        else jar.set(name.trim(), value);
      }
      const type = response.headers.get("content-type") || "";
      const data = type.includes("json") ? await response.json() : await response.text();
      return { status: response.status, location: response.headers.get("location"), data };
    },
    async login(code) {
      const start = await this.request("/login");
      assert.equal(start.status, 302);
      const state = new URL(start.location).searchParams.get("state");
      assert.ok(state, "login redirects to Spotify with a state value");
      const preLoginCookie = this.cookie;
      const callback = await this.request(`/callback?code=${code}&state=${state}`);
      assert.equal(callback.location, "/dashboard.html");
      assert.notEqual(this.cookie, preLoginCookie, "session id is rotated after login");
      return preLoginCookie;
    }
  };
}

test("full flow: login, analysis, consent, ratings, re-login, disconnect", async () => {
  const alice = browser();
  const preLoginCookie = await alice.login("alice");

  // The pre-login cookie no longer grants access (session fixation).
  const stale = browser();
  stale.cookie = preLoginCookie;
  assert.equal((await stale.request("/api/me")).data.authenticated, false);

  const me = await alice.request("/api/me");
  assert.equal(me.data.authenticated, true);
  assert.equal(me.data.profile.email, undefined, "email is not exposed");

  let analysis = (await alice.request("/api/analysis")).data;
  assert.equal(analysis.source, "spotify");
  assert.ok(analysis.score > 0);
  assert.equal(analysis.acclaim.status, "unavailable");
  assert.deepEqual(analysis.listenedAlbums.map((album) => album.album), ["OK Computer", "Palette", "22"]);
  assert.ok(analysis.listenedAlbums.every((album) => album.needsRatings), "with collection off, albums without user ratings ask for ratings");
  assert.equal(analysis.ratingsEnabled, false);

  const okKey = analysis.listenedAlbums[0].key;
  assert.equal((await alice.request("/api/ratings", { method: "POST", json: { key: okKey, rating: 9 } })).status, 403);

  assert.equal((await alice.request("/api/consent", { method: "POST" })).status, 200);
  analysis = (await alice.request("/api/analysis?cached=1")).data;
  assert.equal(analysis.ratingsEnabled, true);

  // "Does the score feel right?" is stored together with the result it rates.
  const feel = await alice.request("/api/feedback", { method: "POST", json: { targetType: "score", targetId: "score-v1", rating: 2 } });
  assert.deepEqual([feel.status, feel.data.linked], [200, true]);
  assert.equal((await alice.request("/api/feedback", { method: "POST", json: { targetType: "score", targetId: "score-v1", rating: 6 } })).status, 400);

  assert.equal((await alice.request("/api/ratings", { method: "POST", json: { key: okKey, rating: 9 } })).status, 200);
  assert.equal((await alice.request("/api/ratings", { method: "POST", json: { key: okKey, rating: 11 } })).status, 400);
  assert.equal((await alice.request("/api/ratings", { method: "POST", json: { key: "someone::else", rating: 5 } })).status, 400);

  analysis = (await alice.request("/api/analysis?cached=1")).data;
  const ok = analysis.listenedAlbums.find((album) => album.key === okKey);
  assert.equal(ok.myRating, 9);
  assert.equal(ok.communityVotes, 0, "alice's own rating does not count for alice");

  // Bob rates the same album; each sees only the other's vote.
  const bob = browser();
  await bob.login("bob");
  await bob.request("/api/analysis");
  await bob.request("/api/consent", { method: "POST" });
  assert.equal((await bob.request("/api/ratings", { method: "POST", json: { key: okKey, rating: 7 } })).status, 200);
  const bobView = (await bob.request("/api/analysis?cached=1")).data.listenedAlbums.find((album) => album.key === okKey);
  assert.deepEqual([bobView.communityVotes, bobView.communityAverage], [1, 9]);
  const aliceView = (await alice.request("/api/analysis?cached=1")).data.listenedAlbums.find((album) => album.key === okKey);
  assert.deepEqual([aliceView.communityVotes, aliceView.communityAverage], [1, 7]);

  // Logging in again keeps the earlier consent and the earlier rating.
  const aliceAgain = browser();
  await aliceAgain.login("alice");
  analysis = (await aliceAgain.request("/api/analysis")).data;
  assert.equal(analysis.ratingsEnabled, true);
  assert.equal(analysis.listenedAlbums.find((album) => album.key === okKey).myRating, 9);

  // Disconnecting deletes alice's data, including her rating.
  const disconnect = await aliceAgain.request("/api/account/disconnect", { method: "POST" });
  assert.equal(disconnect.data.deleted, true);
  const afterDisconnect = (await bob.request("/api/analysis?cached=1")).data.listenedAlbums.find((album) => album.key === okKey);
  assert.equal(afterDisconnect.communityVotes, 0);

  const aliceReturns = browser();
  await aliceReturns.login("alice");
  assert.equal((await aliceReturns.request("/api/analysis")).data.ratingsEnabled, false, "consent is gone after disconnect");
});

test("Apple Music consent survives a renewed token and a new session in the same browser", async () => {
  const dana = browser();
  const first = await dana.request("/api/apple/analysis", { method: "POST", json: { musicUserToken: "music-token-1" } });
  assert.equal(first.status, 200);
  assert.equal(first.data.source, "apple");
  assert.equal(first.data.trend.status, "unsupported");
  assert.equal(first.data.ratingsEnabled, false);
  assert.ok(dana.jar.has("ma_apple"), "the browser gets a long-lived Apple id");
  assert.equal((await dana.request("/api/consent", { method: "POST" })).status, 200);
  const albumKey = first.data.listenedAlbums[0].key;
  assert.equal((await dana.request("/api/ratings", { method: "POST", json: { key: albumKey, rating: 8 } })).status, 200);

  // The session ends and MusicKit hands out a new token.
  dana.cookie = "";
  const again = await dana.request("/api/apple/analysis", { method: "POST", json: { musicUserToken: "music-token-2" } });
  assert.equal(again.data.ratingsEnabled, true);
  assert.equal(again.data.listenedAlbums.find((album) => album.key === albumKey).myRating, 8);

  // A forged Apple id is ignored and replaced.
  const eve = browser();
  eve.jar.set("ma_apple", `${dana.jar.get("ma_apple").split(".")[0]}.forged`);
  const forged = await eve.request("/api/apple/analysis", { method: "POST", json: { musicUserToken: "music-token-3" } });
  assert.equal(forged.data.ratingsEnabled, false);
  assert.notEqual(eve.jar.get("ma_apple"), dana.jar.get("ma_apple"));

  // Disconnecting deletes the data and the Apple id.
  assert.equal((await dana.request("/api/account/disconnect", { method: "POST" })).data.deleted, true);
  assert.equal(dana.jar.has("ma_apple"), false);
  const after = await dana.request("/api/apple/analysis", { method: "POST", json: { musicUserToken: "music-token-2" } });
  assert.equal(after.data.ratingsEnabled, false);
});

test("analysis works without Spotify popularity, genres and batch artist lookup", async () => {
  const user = browser();
  await user.login("newapi");
  const { status, data } = await user.request("/api/analysis");
  assert.equal(status, 200);
  assert.deepEqual([data.metrics.diversity, data.metrics.discovery, data.metrics.mainstream], [null, null, null], "unknown metrics are left out, not guessed");
  assert.equal(data.score, null, "no total from the two metrics that are left");
  assert.equal(data.metrics.label, "자료 부족");
});

test("taste trend compares the three Spotify periods without touching the score", async () => {
  const user = browser();
  await user.login("trendy");
  const { data } = await user.request("/api/analysis");
  assert.equal(data.trend.status, "ready");
  assert.deepEqual(data.trend.periods.map((period) => [period.key, period.enough]), [["long", true], ["medium", true], ["short", true]]);
  assert.equal(data.trend.rising.name, "K-pop / Korean");
  assert.deepEqual([...new Set(data.listenedAlbums.map((album) => album.album))], ["Album medium_term"], "other periods stay out of the analysis");

  const partial = browser();
  await partial.login("noperiods");
  const result = await partial.request("/api/analysis");
  assert.equal(result.status, 200, "a failed period does not break the analysis");
  assert.ok(result.data.score > 0);
  assert.equal(result.data.trend.status, "insufficient");
});

test("login from localhost moves to the 127.0.0.1 address Spotify returns to", async () => {
  const { port } = new URL(base);
  const location = await new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/login", headers: { Host: `localhost:${port}` } }, (response) => {
      response.resume();
      resolve(response.headers.location);
    }).on("error", reject);
  });
  assert.equal(location, `${base}/login`);
});

test("expiring Spotify tokens are refreshed", async () => {
  const carol = browser();
  await carol.login("short-carol");
  const before = fake.refreshes;
  const analysis = await carol.request("/api/analysis");
  assert.equal(analysis.status, 200);
  assert.ok(fake.refreshes > before);
});

test("the health check answers without exposing configuration", async () => {
  const response = await fetch(`${base}/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("requests from other sites and bad callbacks are rejected", async () => {
  const response = await fetch(`${base}/api/consent`, { method: "POST", headers: { Origin: "https://evil.example" } });
  assert.equal(response.status, 403);

  const mallory = browser();
  await mallory.request("/login");
  const forged = await mallory.request("/callback?code=mallory&state=forged");
  assert.equal(forged.location, "/?auth=failed");
});

// The desktop app: PKCE instead of a secret, and the login finishes in the
// system browser, which hands the answer over to the app window.
test("desktop app mode: client ID setup, browser hand-over, PKCE token request", async () => {
  const forms = [];
  const fakeAccounts = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/api/token") forms.push({ form: new URLSearchParams(body), authorization: req.headers.authorization });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.url === "/api/token" ? { access_token: "t", refresh_token: "r", expires_in: 3600 } : { id: "me" }));
  });
  await new Promise((resolve) => fakeAccounts.listen(0, "127.0.0.1", resolve));
  const accounts = `http://127.0.0.1:${fakeAccounts.address().port}`;
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const start = async () => {
    const child = spawn(process.execPath, ["server/app.js"], {
      cwd: root,
      env: {
        ...process.env, APP_MODE: "desktop", HOST: "127.0.0.1", PORT: String(port), SPOTIFY_CLIENT_ID: "", SPOTIFY_CLIENT_SECRET: "ignored",
        SPOTIFY_REDIRECT_URI: `${url}/callback`, SPOTIFY_ACCOUNTS_URL: accounts, SPOTIFY_API_URL: accounts,
        DATABASE_PATH: join(dir, "desktop.sqlite"), ACCLAIM_ENABLED: "0"
      },
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    await new Promise((resolve, reject) => {
      child.once("message", resolve);
      child.once("exit", () => reject(new Error("desktop server did not start")));
    });
    return child;
  };
  const get = (path, cookie = "") => fetch(`${url}${path}`, { redirect: "manual", headers: { cookie } });

  let child = await start();
  try {
    assert.equal((await get("/login")).headers.get("location"), "/?demo=1&missingSpotify=1");
    const saved = await fetch(`${url}/api/app/spotify-client`, { method: "POST", headers: { Origin: url }, body: JSON.stringify({ clientId: "b".repeat(32) }) });
    assert.equal(saved.status, 200);

    // Closing the app closes the channel, which must stop the server.
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.disconnect();
    assert.equal(await exited, 0);
    child = await start();

    const login = await get("/login");
    const cookie = login.headers.getSetCookie()[0].split(";")[0];
    const authorize = new URL(login.headers.get("location"));
    assert.equal(authorize.searchParams.get("client_id"), "b".repeat(32), "client ID survives a restart");
    const search = `?code=c&state=${authorize.searchParams.get("state")}`;

    const message = new Promise((resolve) => child.once("message", resolve));
    assert.equal((await get(`/callback${search}`)).headers.get("location"), "/app-return.html");
    assert.deepEqual(await message, { type: "spotify-callback", search });
    assert.equal((await get(`/callback${search}&app=1`)).headers.get("location"), "/?auth=failed", "no session, no login and no second hand-over");

    assert.equal((await get(`/callback${search}&app=1`, cookie)).headers.get("location"), "/dashboard.html");
    assert.equal(forms.length, 1);
    assert.equal(forms[0].authorization, undefined);
    assert.equal(createHash("sha256").update(forms[0].form.get("code_verifier")).digest("base64url"), authorize.searchParams.get("code_challenge"));
  } finally {
    child.kill();
    await new Promise((resolve) => fakeAccounts.close(resolve));
  }
});

test("the web server has no app settings endpoint", async () => {
  const response = await fetch(`${base}/api/app/spotify-client`, { method: "POST", headers: { Origin: base }, body: "{}" });
  assert.equal(response.status, 404);
});

test("a broken request gets an error answer and does not stop the server", async () => {
  const response = await fetch(`${base}/api/apple/analysis`, { method: "POST", headers: { Origin: base }, body: "{bad" });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_json" });
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test("an address answers only the methods it has", async () => {
  const send = (path, method) => fetch(`${base}${path}`, { method, headers: { Origin: base }, redirect: "manual" });
  assert.equal((await send("/login", "POST")).status, 404);
  assert.equal((await send("/api/consent", "GET")).status, 404);
  assert.equal((await send("/healthz", "HEAD")).status, 200);
});
