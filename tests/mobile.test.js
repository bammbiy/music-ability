// The phone apps run server/app.js in a web page on small stand-ins for Node's
// modules. These tests compare the stand-ins with the real thing and run the
// built engine from start to login.

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeCrypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "music-ability-mobile-"));
process.env.DATABASE_PATH = join(dir, "store.sqlite");

const saved = new Map();
globalThis.localStorage = {
  getItem: (name) => saved.get(name) ?? null,
  setItem: (name, value) => saved.set(name, String(value)),
  removeItem: (name) => saved.delete(name)
};

const shimCrypto = await import("../apps/mobile/web/shim/crypto.js");
const { Bytes } = await import("../apps/mobile/web/shim/globals.js");
const stores = {
  sqlite: await import("../server/store.js"),
  phone: await import("../apps/mobile/web/store.js")
};

test.after(() => {
  stores.sqlite.closeDatabase();
  rmSync(dir, { recursive: true, force: true });
});

test("phone SHA-256 and HMAC give the same values as Node", () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const text = "가a1".repeat(length).slice(0, length);
    for (const encoding of ["hex", "base64url"]) {
      assert.equal(shimCrypto.createHash("sha256").update(text).digest(encoding), nodeCrypto.createHash("sha256").update(text).digest(encoding));
      assert.equal(shimCrypto.createHmac("sha256", `key${text}`).update(text).digest(encoding), nodeCrypto.createHmac("sha256", `key${text}`).update(text).digest(encoding));
    }
  }
  assert.equal(shimCrypto.timingSafeEqual(Bytes.from("abc"), Bytes.from("abc")), true);
  assert.equal(shimCrypto.timingSafeEqual(Bytes.from("abc"), Bytes.from("abd")), false);
});

for (const [name, store] of Object.entries(stores)) {
  test(`${name} store: settings, consent, ratings, scores and deletion`, () => {
    assert.equal(store.getSetting("x"), null);
    store.saveSetting("x", "1");
    store.saveSetting("x", "2");
    assert.equal(store.getSetting("x"), "2");

    const rate = (userId, rating) => store.saveAlbumRating({ userId, key: "k", artist: "a", album: "b", rating });
    assert.throws(() => rate("u1", 5), "nothing is saved without consent");
    for (const userId of ["u1", "u2"]) store.saveConsent({ userId, provider: "spotify", consentedAt: "2026-01-01" });
    assert.equal(store.hasConsent("u1"), true);
    assert.equal(store.hasConsent(null), false);
    rate("u1", 5);
    rate("u1", 9);
    rate("u2", 4);
    assert.deepEqual([...store.getUserRatings("u1", ["k", "none"])], [["k", 9]]);
    assert.deepEqual(store.getCommunityRatings(["k"], "u1").get("k"), { average: 4, votes: 1 }, "own ratings never count");

    const analysis = { score: 61, metrics: {}, buckets: [], genres: [] };
    const first = store.saveAnalysisSnapshot({ userId: "u1", provider: "spotify", analysis });
    assert.ok(Number.isInteger(first));
    store.saveFeedback({ userId: "u1", targetType: "score", targetId: "s", rating: 3, snapshotId: first });
    assert.deepEqual(store.getLatestScores(), [61]);

    store.saveAlbumScore({ key: "k", artist: "a", album: "b", status: "ok", record: { v: 1 }, ttlMs: 1000 });
    store.saveAlbumScore({ key: "old", artist: "a", album: "b", status: "error", record: {}, ttlMs: -1 });
    store.saveArtistProfile({ key: "a", status: "not_found", record: {}, ttlMs: 1000 });
    assert.deepEqual([...store.getAlbumScores(["k", "old", "constructor"])], [["k", { status: "ok", record: { v: 1 } }]]);
    assert.equal(store.getArtistProfiles(["a"]).get("a").status, "not_found");
    assert.deepEqual(store.listAlbumRecords(), [{ v: 1 }]);
    assert.deepEqual(store.getAlbumCacheStats(), { ok: 1, not_found: 0, error: 1 });

    store.deleteUserData("u1");
    assert.equal(store.hasConsent("u1"), false);
    assert.equal(store.getUserRatings("u1", ["k"]).size, 0);
    assert.deepEqual(store.getLatestScores(), []);
  });
}

test("the built engine answers like the server and logs in without a secret", async () => {
  execFileSync(process.execPath, ["scripts/build-mobile.mjs"], { cwd: root });
  const dist = join(root, "apps/mobile/dist");
  saved.clear();

  globalThis.location = new URL("https://phone.test/");
  globalThis.window = globalThis;
  const sent = [];
  const { fetch: realFetch, process: realProcess, Buffer: realBuffer } = globalThis;
  // The page's own files; everything outside goes through the native bridge.
  globalThis.fetch = async (path) => new Response(readFileSync(join(dist, path)));
  globalThis.process = undefined;
  // The stand-in answers first; Node's own fetch still needs the rest.
  globalThis.Buffer = new Proxy(Bytes, { get: (target, name) => (Object.hasOwn(target, name) ? target[name] : realBuffer[name]) });
  try {
    const { startEngine } = await import(pathToFileURL(join(dist, "engine/engine.js")));
    const engine = await startEngine({
      http: async (request) => {
        sent.push(request);
        if (request.url.endsWith("/api/token")) return { status: 200, headers: {}, body: JSON.stringify({ access_token: "t", refresh_token: "r", expires_in: 3600 }) };
        return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "me", display_name: "me" }) };
      }
    });
    const json = async (...args) => (await engine.request(...args)).json();

    assert.deepEqual(
      (({ app, spotifyConfigured }) => ({ app, spotifyConfigured }))(await json("/api/status")),
      { app: "mobile", spotifyConfigured: false }
    );
    assert.ok(Number.isInteger((await json("/api/analysis?demo=1")).score));
    assert.equal(await engine.navigate("/login"), "/?demo=1&missingSpotify=1");

    const save = (clientId) => engine.request("/api/app/spotify-client", { method: "POST", body: JSON.stringify({ clientId }) });
    assert.equal((await save("nope")).status, 400);
    assert.equal((await save("a".repeat(32))).status, 200);

    const login = new URL(await engine.navigate("/login"));
    assert.equal(login.origin, "https://accounts.spotify.com");
    assert.equal(await engine.navigate("/callback?code=c&state=wrong"), "/?auth=failed");
    const again = new URL(await engine.navigate("/login"));
    assert.equal(await engine.navigate(`/callback?code=c&state=${again.searchParams.get("state")}`), "/dashboard.html");

    const token = sent.find((request) => request.url.endsWith("/api/token"));
    const form = new URLSearchParams(token.body);
    assert.equal(form.get("client_id"), "a".repeat(32));
    assert.equal(token.headers.Authorization, undefined);
    assert.equal(nodeCrypto.createHash("sha256").update(form.get("code_verifier")).digest("base64url"), again.searchParams.get("code_challenge"));
    assert.equal((await json("/api/me")).authenticated, true);
    assert.ok(![...saved.values()].some((value) => value.includes("access_token")), "tokens are never stored");
  } finally {
    Object.assign(globalThis, { fetch: realFetch, process: realProcess, Buffer: realBuffer });
  }
});
