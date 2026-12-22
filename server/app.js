import http from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDatabase, closeDatabase, deleteAlbumRating, deleteUserData, getAlbumCacheStats, getLatestScores, getSetting, getUserRatings, hasConsent, saveAlbumRating, saveAnalysisSnapshot, saveConsent, saveFeedback, saveSetting } from "./store.js";
import { albumKey } from "./acclaim/score.js";
import { buildAnalysis, buildTrend } from "./analysis.js";
import { artistsForTrend, artistsToFill, fillFromProfiles } from "./acclaim/artists.js";
import { createAcclaimService } from "./acclaim/index.js";
import { demoDataset } from "./demo.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const rootDir = resolve(__dirname, "..");
const publicDir = join(rootDir, "public");

loadEnv();

const PORT = Number(process.env.PORT || 3003);
// Empty means all interfaces (containers need that); the desktop app sets 127.0.0.1.
const HOST = process.env.HOST || undefined;
// "desktop" or "mobile" when this server runs inside an installed app for one
// person. Apps cannot keep a client secret, so they log in with PKCE.
const APP_MODE = ["desktop", "mobile"].includes(process.env.APP_MODE) ? process.env.APP_MODE : "";
let spotifyClientId = (APP_MODE && getSetting("spotifyClientId")) || process.env.SPOTIFY_CLIENT_ID || "";
const SPOTIFY_CLIENT_SECRET = APP_MODE ? "" : process.env.SPOTIFY_CLIENT_SECRET || "";
const SPOTIFY_REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI || `http://127.0.0.1:${PORT}/callback`;
// Overridable only so integration tests can point at a local fake Spotify.
const SPOTIFY_ACCOUNTS_URL = process.env.SPOTIFY_ACCOUNTS_URL || "https://accounts.spotify.com";
const SPOTIFY_API_URL = process.env.SPOTIFY_API_URL || "https://api.spotify.com";
const APPLE_MUSICKIT_DEVELOPER_TOKEN = process.env.APPLE_MUSICKIT_DEVELOPER_TOKEN || "";
const APPLE_API_URL = process.env.APPLE_API_URL || "https://api.music.apple.com";
// Apple gives no stable account id, and the Music User Token changes when it
// is renewed. A long-lived random id in a signed cookie keeps consent and
// ratings for the same browser instead.
const APPLE_DEVICE_TTL_SECONDS = 365 * 24 * 60 * 60;
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || "";
const NEWS_RSS_URLS = parseList(process.env.NEWS_RSS_URLS);
const SOCIAL_FEED_URLS = parseList(process.env.SOCIAL_FEED_URLS);
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const SESSION_SECRET = resolveSessionSecret();
const USER_HASH_SECRET = process.env.USER_HASH_SECRET || SESSION_SECRET;
const COOKIE_SECURE = IS_PRODUCTION || SPOTIFY_REDIRECT_URI.startsWith("https://");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_SESSION_TTL_MS = 15 * 60 * 1000;
const EXTERNAL_FETCH_TIMEOUT_MS = 8000;
const MEDIA_CACHE_TTL_MS = 5 * 60 * 1000;
const DATASET_REUSE_MS = 15 * 60 * 1000;
const POPULATION_TTL_MS = 10 * 60 * 1000;

const acclaim = createAcclaimService({
  enabled: process.env.ACCLAIM_ENABLED !== "0",
  contact: process.env.ACCLAIM_CONTACT || "",
  discogsToken: process.env.DISCOGS_TOKEN || "",
  lastfmKey: process.env.LASTFM_API_KEY || "",
  sampleFile: join(__dirname, "acclaim", "sample-albums.json")
});
let populationCache = { scores: [], expiresAt: 0 };

const sessions = new Map();
const rateLimits = new Map();
const mediaCache = new Map();
const spotifyScopes = [
  // Only what the analysis reads. The account id from /v1/me needs no scope.
  "user-top-read"
];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

const securityHeaders = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://js-cdn.music.apple.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "connect-src 'self' https://*.apple.com",
    "frame-src https://*.apple.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups"
};

const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
  if (COOKIE_SECURE) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  // Handlers are awaited so their errors reach the catch below. Without it one
  // bad request would be an unhandled rejection and stop the whole server.
  try {
    const url = new URL(req.url || "/", "http://localhost");

    if (req.method === "POST" && !isSameOrigin(req)) {
      return sendJson(res, { error: "forbidden_origin" }, 403);
    }

    const limit = rateLimitFor(url.pathname, req.method);
    if (limit && !allowRequest(req, limit)) {
      res.setHeader("Retry-After", String(Math.ceil(limit.windowMs / 1000)));
      return sendJson(res, { error: "rate_limited" }, 429);
    }

    // For the deploy platform's health check. Says nothing about configuration.
    if (url.pathname === "/healthz") {
      let ok = false;
      try {
        ok = checkDatabase();
      } catch (error) {
        console.error("health check failed", error);
      }
      return sendJson(res, { ok }, ok ? 200 : 503);
    }

    if (url.pathname === "/api/status") {
      return sendJson(res, {
        spotifyConfigured: spotifyConfigured(),
        app: APP_MODE || null,
        spotifyRedirectUri: APP_MODE ? SPOTIFY_REDIRECT_URI : null,
        appleConfigured: Boolean(APPLE_MUSICKIT_DEVELOPER_TOKEN),
        appleDeveloperToken: APPLE_MUSICKIT_DEVELOPER_TOKEN || null,
        demoAvailable: true,
        dataCollection: {
          enabled: true,
          consentRequired: true
        }
      });
    }

    if (url.pathname === "/login") {
      return await handleLogin(req, res);
    }

    if (url.pathname === "/callback") {
      return await handleCallback(req, res, url);
    }

    if (url.pathname === "/api/me") {
      return await handleMe(req, res);
    }

    if (url.pathname === "/api/analysis") {
      return await handleAnalysis(req, res, url);
    }

    if (url.pathname === "/api/acclaim/status") {
      return sendJson(res, { ...acclaim.status(), cache: getAlbumCacheStats(), calibration: acclaim.calibration() });
    }

    if (url.pathname === "/api/apple/analysis" && req.method === "POST") {
      return await handleAppleAnalysis(req, res);
    }

    if (url.pathname === "/api/media" && req.method === "GET") {
      return await handleMedia(req, res, url);
    }

    if (url.pathname === "/api/consent" && req.method === "POST") {
      return await handleConsent(req, res);
    }

    if (url.pathname === "/api/account/disconnect" && req.method === "POST") {
      return await handleDisconnect(req, res);
    }

    if (APP_MODE && url.pathname === "/api/app/spotify-client" && req.method === "POST") {
      return await handleSpotifyClient(req, res);
    }

    if (url.pathname === "/api/feedback" && req.method === "POST") {
      return await handleFeedback(req, res);
    }

    if (url.pathname === "/api/ratings" && req.method === "POST") {
      return await handleAlbumRating(req, res);
    }

    return await serveStatic(res, url.pathname);
  } catch (error) {
    if (error instanceof HttpError) {
      return sendJson(res, { error: error.code }, error.status);
    }
    console.error(error);
    return sendJson(res, { error: "server_error" }, 500);
  }
});

// Browser timers (phone apps) have no unref.
setInterval(sweepExpiredState, 60 * 1000).unref?.();

server.listen(PORT, HOST, () => {
  console.log(`Music Ability running at http://localhost:${PORT}`);
  if (APP_MODE === "desktop") process.send?.({ type: "ready" });
});

// Containers stop with SIGTERM: finish open requests, then close the database
// so the SQLite write-ahead log is folded back into the main file.
// The desktop app closes the IPC channel instead, also when it crashes.
for (const signal of ["SIGTERM", "SIGINT", ...(APP_MODE === "desktop" ? ["disconnect"] : [])]) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

function spotifyConfigured() {
  return Boolean(spotifyClientId && (SPOTIFY_CLIENT_SECRET || APP_MODE));
}

// Token requests: the web server proves itself with its secret, apps only name
// themselves (PKCE proves the login instead).
function spotifyTokenRequest(form) {
  const body = new URLSearchParams(form);
  const headers = { "Content-Type": "application/x-www-form-urlencoded" };
  if (SPOTIFY_CLIENT_SECRET) {
    headers.Authorization = `Basic ${Buffer.from(`${spotifyClientId}:${SPOTIFY_CLIENT_SECRET}`).toString("base64")}`;
  } else {
    body.set("client_id", spotifyClientId);
  }
  return fetch(`${SPOTIFY_ACCOUNTS_URL}/api/token`, {
    method: "POST",
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    headers,
    body
  });
}

// Installed apps only: remembers which Spotify developer app to log in with.
// A client ID is public, not a secret.
async function handleSpotifyClient(req, res) {
  const clientId = String((await readJson(req)).clientId || "").trim();
  if (!/^[0-9a-f]{32}$/i.test(clientId)) throw new HttpError(400, "invalid_client_id");
  saveSetting("spotifyClientId", clientId);
  spotifyClientId = clientId;
  return sendJson(res, { saved: true });
}

async function handleLogin(req, res) {
  if (!spotifyConfigured()) {
    redirect(res, "/?demo=1&missingSpotify=1");
    return;
  }

  // Spotify only accepts 127.0.0.1 for local apps, not localhost. The session
  // cookie belongs to one host, so start on the host Spotify will return to.
  const callback = new URL(SPOTIFY_REDIRECT_URI);
  if (/^localhost(:|$)/.test(req.headers.host || "") && callback.hostname === "127.0.0.1") {
    redirect(res, `${callback.origin}/login`);
    return;
  }

  const sessionId = getOrCreateSession(req, res);
  const state = randomBytes(16).toString("hex");
  const session = sessions.get(sessionId);
  session.state = state;

  const authUrl = new URL(`${SPOTIFY_ACCOUNTS_URL}/authorize`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", spotifyClientId);
  authUrl.searchParams.set("scope", spotifyScopes.join(" "));
  authUrl.searchParams.set("redirect_uri", SPOTIFY_REDIRECT_URI);
  authUrl.searchParams.set("state", state);
  if (!SPOTIFY_CLIENT_SECRET) {
    session.codeVerifier = randomBytes(48).toString("hex");
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("code_challenge", createHash("sha256").update(session.codeVerifier).digest("base64url"));
  }

  redirect(res, authUrl.toString());
}

async function handleCallback(req, res, url) {
  const session = getSession(req);
  // The desktop app logs in through the system browser, which does not have
  // the app window's session. Hand the answer to the app; its window opens
  // this address again (app=1) and the state check below happens there.
  if (APP_MODE === "desktop" && !session && url.searchParams.get("app") !== "1") {
    process.send?.({ type: "spotify-callback", search: url.search });
    redirect(res, "/app-return.html");
    return;
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const expectedState = session?.state;
  const codeVerifier = session?.codeVerifier;
  if (session) {
    delete session.state;
    delete session.codeVerifier;
  }
  if (!session || !code || !state || !expectedState || !safeEqual(state, expectedState)) {
    redirect(res, "/?auth=failed");
    return;
  }

  const tokenResponse = await spotifyTokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: SPOTIFY_REDIRECT_URI,
    ...(codeVerifier ? { code_verifier: codeVerifier } : {})
  }).catch(() => null);

  if (!tokenResponse?.ok) {
    redirect(res, "/?auth=token_failed");
    return;
  }

  const token = await tokenResponse.json();
  const profileResponse = await fetch(`${SPOTIFY_API_URL}/v1/me`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS)
  });
  const profile = profileResponse.ok ? await profileResponse.json() : null;
  const providerAccount = profile?.account_id || profile?.id;

  // Issue a fresh session id after login so a pre-login cookie cannot be reused (session fixation).
  sessions.delete(session.id);
  const userId = providerAccount ? hashProviderAccount("spotify", providerAccount) : null;
  createSession(res, {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: Date.now() + token.expires_in * 1000,
    userId,
    provider: "spotify",
    // Returning users who consented before stay opted in.
    analysisConsent: hasConsent(userId)
  });

  redirect(res, "/dashboard.html");
}

async function handleMe(req, res) {
  const session = getSession(req);
  if (!session?.accessToken) {
    return sendJson(res, { authenticated: false });
  }

  const profile = await spotifyGet(session, `${SPOTIFY_API_URL}/v1/me`);
  return sendJson(res, {
    authenticated: true,
    profile: {
      id: profile.id,
      displayName: profile.display_name,
      image: profile.images?.[0]?.url || null,
      country: profile.country
    }
  });
}

async function handleAnalysis(req, res, url) {
  const demo = url.searchParams.get("demo") === "1";
  const session = getSession(req);

  if (demo || (!session?.accessToken && !session?.lastDataset)) {
    return sendJson(res, analyze(demoDataset, { sample: true }));
  }

  // Follow-up polls while album scores are collected reuse the dataset from
  // the first request instead of calling the provider API again.
  if (url.searchParams.get("cached") === "1" && session.lastDataset && session.lastDatasetAt > Date.now() - DATASET_REUSE_MS) {
    return sendJson(res, analyzeForSession(session, session.lastDataset));
  }

  if (!session.accessToken) {
    throw new HttpError(401, "spotify_reauth_required");
  }

  const top = (type, range) => spotifyGet(session, `${SPOTIFY_API_URL}/v1/me/top/${type}?limit=50&time_range=${range}`);
  // The other periods only feed the taste trend, so they may fail.
  const optional = (type, range) => top(type, range).catch(() => null);
  const [topArtists, topTracks, longArtists, longTracks, shortArtists, shortTracks] = await Promise.all([
    top("artists", "medium_term"),
    top("tracks", "medium_term"),
    optional("artists", "long_term"),
    optional("tracks", "long_term"),
    optional("artists", "short_term"),
    optional("tracks", "short_term")
  ]);

  const artistById = new Map();
  const addArtists = (artists) => {
    for (const artist of artists || []) {
      if (!artistById.has(artist.id)) artistById.set(artist.id, normalizeArtist(artist));
    }
  };
  const trackArtists = (tracks) => (tracks?.items || []).flatMap((track) => track.artists || []);
  addArtists(topArtists.items);
  // Full artist objects first: the ones inside tracks carry no genres.
  const otherArtists = new Map([...(longArtists?.items || []), ...(shortArtists?.items || [])].map((artist) => [artist.id, artist]));
  addArtists(trackArtists(topTracks).map((artist) => otherArtists.get(artist.id) || artist));
  // Only artists of the main period count toward the score.
  const mainIds = [...artistById.keys()];
  addArtists([...trackArtists(longTracks), ...trackArtists(shortTracks)].map((artist) => otherArtists.get(artist.id) || artist));

  const missingArtists = [...artistById.values()].filter((artist) => artist.genres.length === 0);
  await hydrateArtistGenres(session, artistById, missingArtists);

  const normalizeTracks = (tracks) => tracks && (tracks.items || []).map((track) => normalizeTrack(track, artistById));
  const dataset = {
    source: "spotify",
    provider: "spotify",
    generatedAt: new Date().toISOString(),
    artists: mainIds.map((id) => artistById.get(id)),
    tracks: normalizeTracks(topTracks),
    periods: { long: normalizeTracks(longTracks), short: normalizeTracks(shortTracks) }
  };

  rememberDataset(session, dataset);
  return sendJson(res, analyzeForSession(session, dataset));
}

function analyze(dataset, { sample = false, userId = "" } = {}) {
  const albums = (dataset.tracks || []).map((track) => ({ artist: track.artists?.[0]?.name, album: track.album }));
  const wanted = artistsToFill(dataset);
  const artists = sample ? { profiles: new Map(), pending: 0 } : acclaim.lookupArtists(wanted);
  const acclaimData = acclaim.lookup(albums, { sample, excludeUserId: userId });
  const filled = fillFromProfiles(dataset, artists.profiles, acclaimData.summaries);
  const analysis = buildAnalysis(filled.dataset, {
    acclaim: acclaimData,
    population: sample ? [] : populationScores()
  });
  analysis.enrichment = { pending: artists.pending, genres: filled.genresFilled, popularity: filled.popularityFilled };
  analysis.trend = trendFor(dataset, { sample, wanted, profiles: artists.profiles, pending: artists.pending, summaries: acclaimData.summaries });
  return analysis;
}

// Artists of the other periods are queued after the ones the score needs, and
// the score never waits for them.
function trendFor(dataset, { sample, wanted, profiles, pending, summaries }) {
  // Apple Music only gives recently played songs, without periods.
  if (!dataset.periods) return { status: "unsupported", periods: [], channels: [], pending: 0 };
  const extra = sample ? { profiles: new Map(), pending: 0 } : acclaim.lookupArtists(artistsForTrend(dataset, wanted));
  const known = new Map([...profiles, ...extra.profiles]);
  const { long, short } = dataset.periods;
  const parts = [["long", long], ["medium", dataset.tracks], ["short", short]];
  // Filled together so an artist gets the same genres in every period.
  const { tracks } = fillFromProfiles({ tracks: parts.flatMap(([, list]) => list || []) }, known, summaries).dataset;
  let offset = 0;
  const periods = parts.map(([key, list]) => {
    const start = offset;
    offset += list?.length || 0;
    return { key, tracks: tracks.slice(start, offset) };
  });
  return { ...buildTrend(periods), pending: pending + extra.pending };
}

function analyzeForSession(session, dataset) {
  const analysis = analyze(dataset, { userId: session.userId || "" });
  const mine = getUserRatings(session.analysisConsent ? session.userId : "", analysis.listenedAlbums.map((album) => album.key));
  analysis.listenedAlbums = analysis.listenedAlbums.map((album) => ({ ...album, myRating: mine.get(album.key) ?? null }));
  analysis.ratingsEnabled = Boolean(session.analysisConsent && session.userId);
  const settled = !["collecting", "updating"].includes(analysis.acclaim.status) && !analysis.enrichment.pending;
  // Store one snapshot per dataset, once album scores have settled.
  if (settled && analysis.score !== null && !session.lastDatasetSaved && session.analysisConsent && session.userId) {
    session.lastSnapshotId = saveAnalysisSnapshot({ userId: session.userId, provider: dataset.provider, analysis });
    session.lastDatasetSaved = true;
  }
  return analysis;
}

function rememberDataset(session, dataset) {
  session.lastDataset = dataset;
  session.lastDatasetAt = Date.now();
  session.lastDatasetSaved = false;
  session.lastSnapshotId = null;
}

function populationScores() {
  if (populationCache.expiresAt < Date.now()) {
    populationCache = { scores: getLatestScores(), expiresAt: Date.now() + POPULATION_TTL_MS };
  }
  return populationCache.scores;
}

async function handleAppleAnalysis(req, res) {
  if (!APPLE_MUSICKIT_DEVELOPER_TOKEN) {
    return sendJson(res, { error: "apple_not_configured" }, 503);
  }

  const payload = await readJson(req);
  const musicUserToken = String(payload.musicUserToken || "").trim();
  if (!musicUserToken || musicUserToken.length > 4096) {
    return sendJson(res, { error: "music_user_token_required" }, 400);
  }

  const response = await fetch(`${APPLE_API_URL}/v1/me/recent/played/tracks?limit=30`, {
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${APPLE_MUSICKIT_DEVELOPER_TOKEN}`,
      "Music-User-Token": musicUserToken
    }
  });

  if (!response.ok) {
    const status = response.status === 401 || response.status === 403 ? 401 : 502;
    return sendJson(res, { error: "apple_api_failed" }, status);
  }

  const appleData = await response.json();
  const dataset = normalizeAppleDataset(appleData);
  const session = getOrCreateSession(req, res);
  const sessionData = sessions.get(session);
  const appleUserId = hashProviderAccount("apple", appleDeviceId(req, res));
  if (sessionData.userId !== appleUserId) {
    // Consent is tied to one provider account; never carry it over to a different one.
    sessionData.userId = appleUserId;
    sessionData.analysisConsent = hasConsent(appleUserId);
  }
  sessionData.provider = "apple";

  rememberDataset(sessionData, dataset);
  return sendJson(res, analyzeForSession(sessionData, dataset));
}

async function handleMedia(req, res, url) {
  const query = (url.searchParams.get("q") || "new music").trim().slice(0, 120) || "new music";
  const cacheKey = query.toLowerCase();
  const cached = mediaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return sendJson(res, cached.payload);
  }

  const [youtube, news, social] = await Promise.all([
    fetchYouTubeMedia(query),
    fetchFeedMedia(NEWS_RSS_URLS, "article"),
    fetchFeedMedia(SOCIAL_FEED_URLS, "social")
  ]);

  const payload = {
    query,
    items: [...youtube, ...news, ...social].sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0)),
    configured: {
      youtube: Boolean(YOUTUBE_API_KEY),
      news: NEWS_RSS_URLS.length > 0,
      social: SOCIAL_FEED_URLS.length > 0
    }
  };
  if (mediaCache.size >= 500) mediaCache.delete(mediaCache.keys().next().value);
  mediaCache.set(cacheKey, { payload, expiresAt: Date.now() + MEDIA_CACHE_TTL_MS });
  return sendJson(res, payload);
}

async function fetchYouTubeMedia(query) {
  if (!YOUTUBE_API_KEY) return [];
  const endpoint = new URL("https://www.googleapis.com/youtube/v3/search");
  endpoint.searchParams.set("part", "snippet");
  endpoint.searchParams.set("q", query);
  endpoint.searchParams.set("type", "video");
  endpoint.searchParams.set("order", "date");
  endpoint.searchParams.set("maxResults", "6");
  endpoint.searchParams.set("relevanceLanguage", "ko");
  endpoint.searchParams.set("key", YOUTUBE_API_KEY);

  let payload;
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) });
    if (!response.ok) return [];
    payload = await response.json();
  } catch {
    return [];
  }
  return (payload.items || []).filter((item) => item.id?.videoId).map((item) => ({
    type: "video",
    source: "YouTube",
    title: item.snippet?.title || "YouTube video",
    description: stripMarkup(item.snippet?.description || ""),
    url: `https://www.youtube.com/watch?v=${encodeURIComponent(item.id.videoId)}`,
    image: safeHttpUrl(item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url),
    publishedAt: item.snippet?.publishedAt || null,
    author: item.snippet?.channelTitle || ""
  }));
}

async function fetchFeedMedia(urls, type) {
  const results = await Promise.all(urls.map(async (feedUrl) => {
    try {
      const response = await fetch(feedUrl, {
        headers: { Accept: "application/rss+xml, application/atom+xml, application/xml" },
        signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS)
      });
      if (!response.ok) return [];
      const xml = (await response.text()).slice(0, 2 * 1024 * 1024);
      return parseFeed(xml, feedUrl, type);
    } catch {
      return [];
    }
  }));
  return results.flat().slice(0, 20);
}

function parseFeed(xml, sourceUrl, type) {
  const blocks = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((match) => match[0]);
  const source = new URL(sourceUrl).hostname.replace(/^www\./, "");
  return blocks.slice(0, 10).map((block) => {
    const title = stripMarkup(decodeXml(extractTag(block, "title")));
    const description = stripMarkup(decodeXml(extractTag(block, "description") || extractTag(block, "summary")));
    const link = safeHttpUrl(decodeXml(extractTag(block, "link") || block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || ""));
    const publishedAt = extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated") || null;
    return { type, source, title, description, url: link, image: null, publishedAt, author: source };
  }).filter((item) => item.title && item.url);
}

function extractTag(xml, tag) {
  return xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"))?.[1]?.trim() || "";
}

function stripMarkup(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
}

function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function normalizeAppleDataset(payload) {
  const tracks = (payload.data || [])
    .filter((resource) => resource.type === "songs")
    .map((resource) => {
      const attributes = resource.attributes || {};
      const artist = {
        id: attributes.artistName || "unknown",
        name: attributes.artistName || "Unknown artist",
        genres: attributes.genreNames || [],
        popularity: null,
        image: null
      };
      return {
        id: resource.id,
        name: attributes.name || "Unknown track",
        album: attributes.albumName || "",
        image: attributes.artwork?.url?.replace("{w}", "300").replace("{h}", "300") || null,
        popularity: null,
        releaseDate: attributes.releaseDate || "",
        durationMs: attributes.durationInMillis || 0,
        artists: [artist]
      };
    });

  const artists = new Map();
  for (const track of tracks) {
    for (const artist of track.artists) artists.set(artist.name, artist);
  }

  return {
    source: "apple",
    provider: "apple",
    generatedAt: new Date().toISOString(),
    artists: [...artists.values()],
    tracks
  };
}

function handleConsent(req, res) {
  const session = getSession(req);
  if (!session?.userId) return sendJson(res, { error: "not_authenticated" }, 401);

  session.analysisConsent = true;
  session.consentAt = new Date().toISOString();
  saveConsent({ userId: session.userId, provider: session.provider || "unknown", consentedAt: session.consentAt });
  return sendJson(res, { consented: true, consentAt: session.consentAt });
}

function handleDisconnect(req, res) {
  const session = getSession(req);
  if (session) {
    if (session.userId) deleteUserData(session.userId);
    sessions.delete(session.id);
  }
  appendCookie(res, sessionCookie("", 0));
  appendCookie(res, appleDeviceCookie("", 0));
  return sendJson(res, { disconnected: true, deleted: true });
}

// Album ratings from users who consented to data collection. Only albums in
// the user's own current listening data can be rated, which keeps ratings tied
// to real listening and limits spam. rating: 1-10, or null to remove.
async function handleAlbumRating(req, res) {
  const session = getSession(req);
  if (!session?.userId || !session.analysisConsent) {
    return sendJson(res, { error: "consent_required" }, 403);
  }
  if (!session.lastDataset) {
    return sendJson(res, { error: "analysis_required" }, 409);
  }

  const payload = await readJson(req);
  const key = String(payload.key || "");
  const rating = payload.rating === null ? null : Number(payload.rating);
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 10)) {
    return sendJson(res, { error: "invalid_rating" }, 400);
  }

  const track = (session.lastDataset.tracks || []).find((item) => albumKey(item.artists?.[0]?.name, item.album) === key);
  if (!key || !track) {
    return sendJson(res, { error: "album_not_in_listening" }, 400);
  }

  if (rating === null) {
    deleteAlbumRating({ userId: session.userId, key });
  } else {
    saveAlbumRating({ userId: session.userId, key, artist: String(track.artists[0].name).slice(0, 200), album: String(track.album).slice(0, 300), rating });
  }
  return sendJson(res, { saved: true, key, rating });
}

async function handleFeedback(req, res) {
  const session = getSession(req);
  if (!session?.userId || !session.analysisConsent) {
    return sendJson(res, { error: "consent_required" }, 403);
  }

  const payload = await readJson(req);
  const targetType = String(payload.targetType || "").trim();
  const targetId = String(payload.targetId || "").trim();
  const rating = Number(payload.rating);
  // "score": does the score feel too low (1) ... right (3) ... too high (5)?
  const validTypes = new Set(["analysis", "score", "genre", "track"]);

  if (!validTypes.has(targetType) || !targetId || targetId.length > 120 || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return sendJson(res, { error: "invalid_feedback" }, 400);
  }

  // Link the answer to the result it was given for, which weight learning needs.
  // Consenting after the result was shown means it has not been saved yet.
  if ((targetType === "analysis" || targetType === "score") && !session.lastSnapshotId && session.lastDataset) {
    analyzeForSession(session, session.lastDataset);
  }
  const snapshotId = targetType === "analysis" || targetType === "score" ? session.lastSnapshotId || null : null;
  saveFeedback({ userId: session.userId, targetType, targetId, rating, snapshotId });
  return sendJson(res, { saved: true, linked: Boolean(snapshotId) });
}

async function hydrateArtistGenres(session, artistById, missingArtists) {
  const ids = missingArtists.map((artist) => artist.id).filter(Boolean);
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    if (chunk.length === 0) continue;
    let data;
    try {
      data = await spotifyGet(session, `${SPOTIFY_API_URL}/v1/artists?ids=${chunk.join(",")}`);
    } catch (error) {
      // Spotify removed this lookup for small apps (February 2026). Genres are
      // optional here: open artist profiles fill them in afterwards.
      if (error instanceof HttpError && error.status === 401) throw error;
      return;
    }
    for (const artist of data.artists || []) {
      if (artist) artistById.set(artist.id, normalizeArtist(artist));
    }
  }
}

async function spotifyGet(session, endpoint) {
  await ensureFreshSpotifyToken(session);
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS)
  });

  if (response.status === 401) {
    throw new HttpError(401, "spotify_reauth_required");
  }
  if (!response.ok) {
    console.error(`Spotify API failed: ${response.status} ${endpoint}`);
    throw new HttpError(502, "spotify_api_failed");
  }

  return response.json();
}

async function ensureFreshSpotifyToken(session) {
  if (!session.expiresAt || session.expiresAt - 60 * 1000 > Date.now()) return;
  if (!session.refreshToken) throw new HttpError(401, "spotify_reauth_required");

  session.refreshing ||= (async () => {
    const response = await spotifyTokenRequest({ grant_type: "refresh_token", refresh_token: session.refreshToken });
    if (!response.ok) {
      delete session.accessToken;
      delete session.refreshToken;
      throw new HttpError(401, "spotify_reauth_required");
    }
    const token = await response.json();
    session.accessToken = token.access_token;
    session.expiresAt = Date.now() + token.expires_in * 1000;
    if (token.refresh_token) session.refreshToken = token.refresh_token;
  })().finally(() => {
    delete session.refreshing;
  });

  return session.refreshing;
}

function normalizeArtist(artist) {
  return {
    id: artist.id,
    name: artist.name,
    genres: artist.genres || [],
    popularity: artist.popularity ?? null,
    image: artist.images?.[0]?.url || null
  };
}

function normalizeTrack(track, artistById) {
  const artists = (track.artists || []).map((artist) => artistById.get(artist.id) || normalizeArtist(artist));
  return {
    id: track.id,
    name: track.name,
    album: track.album?.name || "",
    image: track.album?.images?.[0]?.url || null,
    popularity: track.popularity ?? null,
    releaseDate: track.album?.release_date || "",
    durationMs: track.duration_ms || 0,
    artists
  };
}

function getOrCreateSession(req, res) {
  const existing = getSession(req);
  if (existing) return existing.id;
  return createSession(res).id;
}

function createSession(res, data = {}) {
  const sessionId = randomBytes(24).toString("hex");
  const now = Date.now();
  const session = { ...data, id: sessionId, createdAt: now, lastSeenAt: now };
  sessions.set(sessionId, session);
  appendCookie(res, sessionCookie(`${sessionId}.${signSession(sessionId)}`, SESSION_TTL_MS / 1000));
  return session;
}

function sessionCookie(value, maxAgeSeconds) {
  return `ma_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${COOKIE_SECURE ? "; Secure" : ""}`;
}

function appleDeviceCookie(value, maxAgeSeconds) {
  return `ma_apple=${value}; HttpOnly; SameSite=Lax; Path=/api; Max-Age=${maxAgeSeconds}${COOKIE_SECURE ? "; Secure" : ""}`;
}

function appendCookie(res, cookie) {
  res.appendHeader("Set-Cookie", cookie);
}

// Returns this browser's Apple Music id, issuing one if it has none yet.
function appleDeviceId(req, res) {
  const match = (req.headers.cookie || "").match(/(?:^|;\s*)ma_apple=([^;]+)/);
  if (match) {
    const [id, signature] = match[1].split(".");
    if (id && signature && safeEqual(signSession(`apple:${id}`), signature)) return id;
  }
  const id = randomBytes(24).toString("hex");
  appendCookie(res, appleDeviceCookie(`${id}.${signSession(`apple:${id}`)}`, APPLE_DEVICE_TTL_SECONDS));
  return id;
}

function getSession(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/(?:^|;\s*)ma_session=([^;]+)/);
  if (!match) return null;
  const [sessionId, signature] = match[1].split(".");
  if (!sessionId || !signature || !safeEqual(signSession(sessionId), signature)) return null;
  const session = sessions.get(sessionId);
  if (!session || isSessionExpired(session, Date.now())) return null;
  session.lastSeenAt = Date.now();
  return session;
}

function isSessionExpired(session, now) {
  const idleLimit = session.accessToken || session.userId ? SESSION_TTL_MS : PENDING_SESSION_TTL_MS;
  return now - session.lastSeenAt > idleLimit;
}

function sweepExpiredState() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (isSessionExpired(session, now)) sessions.delete(id);
  }
  for (const [key, entry] of rateLimits) {
    if (entry.resetAt <= now) rateLimits.delete(key);
  }
  for (const [key, entry] of mediaCache) {
    if (entry.expiresAt <= now) mediaCache.delete(key);
  }
}

function signSession(sessionId) {
  return createHmac("sha256", SESSION_SECRET).update(sessionId).digest("hex").slice(0, 32);
}

function hashProviderAccount(provider, accountId) {
  return `${provider}:${createHmac("sha256", USER_HASH_SECRET).update(`${provider}:${accountId}`).digest("hex").slice(0, 32)}`;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

function safeHttpUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] !== "cross-site";
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function rateLimitFor(pathname, method) {
  if (pathname === "/api/media") return { key: "media", max: 30, windowMs: 60 * 1000 };
  if (pathname === "/login" || pathname === "/callback") return { key: "auth", max: 20, windowMs: 60 * 1000 };
  if (pathname.startsWith("/api/") && method === "POST") return { key: "post", max: 30, windowMs: 60 * 1000 };
  if (pathname === "/api/analysis") return { key: "analysis", max: 40, windowMs: 60 * 1000 };
  return null;
}

function allowRequest(req, { key, max, windowMs }) {
  const bucketKey = `${key}:${req.socket.remoteAddress || "unknown"}`;
  const now = Date.now();
  const entry = rateLimits.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    rateLimits.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= max;
}

function resolveSessionSecret() {
  // An installed app makes its own secret once, so the anonymous user ID (and
  // the consent and ratings under it) stays the same after a restart.
  if (APP_MODE) {
    let secret = getSetting("sessionSecret");
    if (!secret) {
      secret = randomBytes(32).toString("hex");
      saveSetting("sessionSecret", secret);
    }
    return secret;
  }
  const configured = process.env.SESSION_SECRET || "";
  const placeholder = !configured || configured.startsWith("change_this") || configured === "use_a_long_random_value" || configured === "dev-session-secret";
  if (!placeholder && configured.length >= 32) return configured;
  if (IS_PRODUCTION) {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters in production.");
  }
  console.warn("SESSION_SECRET is missing or weak; using a random per-process secret (sessions reset on restart).");
  return randomBytes(32).toString("hex");
}

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024) throw new HttpError(413, "request_too_large");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

function parseList(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean).slice(0, 20);
}

async function serveStatic(res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = resolve(publicDir, `.${safePath}`);
  if (!filePath.startsWith(publicDir + sep)) {
    return sendText(res, "Not found", 404);
  }

  try {
    const content = await readFile(filePath);
    res.writeHead(200, { "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream" });
    res.end(content);
  } catch {
    sendText(res, "Not found", 404);
  }
}

function sendJson(res, payload, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendText(res, text, status = 200) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function loadEnv() {
  try {
    const envPath = join(rootDir, ".env");
    if (!existsSync(envPath)) return;
    const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const index = trimmed.indexOf("=");
      if (index === -1) continue;
      const key = trimmed.slice(0, index).trim();
      const value = trimmed.slice(index + 1).trim();
      process.env[key] ||= value;
    }
  } catch {
    // Running without .env is supported through demo mode.
  }
}
