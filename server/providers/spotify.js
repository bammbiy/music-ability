// Spotify login (authorization code, with PKCE in installed apps) and the
// listening data read from the Web API.

import { createHash, randomBytes } from "node:crypto";
import {
  APP_MODE, EXTERNAL_FETCH_TIMEOUT_MS, SPOTIFY_ACCOUNTS_URL, SPOTIFY_API_URL, SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REDIRECT_URI
} from "../config.js";
import { HttpError } from "../http/messages.js";
import { getSetting, saveSetting } from "../store.js";

// Only what the analysis reads. The account id from /v1/me needs no scope.
const SCOPE = "user-top-read";
const TOKEN_REFRESH_MARGIN_MS = 60 * 1000;
const ARTIST_BATCH_SIZE = 50;

let clientId = (APP_MODE && getSetting("spotifyClientId")) || SPOTIFY_CLIENT_ID;

export function spotifyConfigured() {
  return Boolean(clientId && (SPOTIFY_CLIENT_SECRET || APP_MODE));
}

// Installed apps only: remembers which Spotify developer app to log in with.
// A client ID is public, not a secret.
export function setSpotifyClientId(value) {
  saveSetting("spotifyClientId", value);
  clientId = value;
}

// Returns the address to send the user to, and what the callback needs to
// check the answer: { url, state, codeVerifier }.
export function startLogin() {
  const state = randomBytes(16).toString("hex");
  const url = new URL(`${SPOTIFY_ACCOUNTS_URL}/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("redirect_uri", SPOTIFY_REDIRECT_URI);
  url.searchParams.set("state", state);
  if (SPOTIFY_CLIENT_SECRET) return { url: url.toString(), state };

  const codeVerifier = randomBytes(48).toString("hex");
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", createHash("sha256").update(codeVerifier).digest("base64url"));
  return { url: url.toString(), state, codeVerifier };
}

// Trades the callback's code for session tokens; null when Spotify refuses.
export async function exchangeCode(code, codeVerifier) {
  const response = await requestToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: SPOTIFY_REDIRECT_URI,
    ...(codeVerifier ? { code_verifier: codeVerifier } : {})
  }).catch(() => null);
  if (!response?.ok) return null;
  const token = await response.json();
  return { accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: expiryTime(token) };
}

// The account id behind an access token, or null when Spotify does not say.
export async function fetchAccountId(accessToken) {
  const response = await fetchApi(accessToken, "/v1/me");
  const profile = response.ok ? await response.json() : null;
  return profile?.account_id || profile?.id || null;
}

export function fetchProfile(session) {
  return getJson(session, "/v1/me");
}

// Top artists and tracks as a provider-neutral dataset. The last six months
// feed the score; the longer and shorter periods only feed the taste trend.
export async function fetchSpotifyDataset(session) {
  const top = (type, range) => getJson(session, `/v1/me/top/${type}?limit=50&time_range=${range}`);
  // Without the other periods there is still a score, so they may fail.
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
  // Full artist objects first: the ones inside tracks carry no genres.
  const fullArtists = new Map([...(longArtists?.items || []), ...(shortArtists?.items || [])].map((artist) => [artist.id, artist]));
  const trackArtists = (tracks) => (tracks?.items || [])
    .flatMap((track) => track.artists || [])
    .map((artist) => fullArtists.get(artist.id) || artist);

  addArtists(topArtists.items);
  addArtists(trackArtists(topTracks));
  // Only artists of the main period count toward the score.
  const mainIds = [...artistById.keys()];
  addArtists([...trackArtists(longTracks), ...trackArtists(shortTracks)]);
  await addMissingGenres(session, artistById);

  const normalizeTracks = (tracks) => tracks && (tracks.items || []).map((track) => normalizeTrack(track, artistById));
  return {
    source: "spotify",
    provider: "spotify",
    generatedAt: new Date().toISOString(),
    artists: mainIds.map((id) => artistById.get(id)),
    tracks: normalizeTracks(topTracks),
    periods: { long: normalizeTracks(longTracks), short: normalizeTracks(shortTracks) }
  };
}

async function addMissingGenres(session, artistById) {
  const ids = [...artistById.values()].filter((artist) => artist.id && !artist.genres.length).map((artist) => artist.id);
  for (let start = 0; start < ids.length; start += ARTIST_BATCH_SIZE) {
    let data;
    try {
      data = await getJson(session, `/v1/artists?ids=${ids.slice(start, start + ARTIST_BATCH_SIZE).join(",")}`);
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

function fetchApi(accessToken, path) {
  return fetch(`${SPOTIFY_API_URL}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS)
  });
}

async function getJson(session, path) {
  await refreshTokenIfNeeded(session);
  const response = await fetchApi(session.accessToken, path);
  if (response.status === 401) throw new HttpError(401, "spotify_reauth_required");
  if (!response.ok) {
    console.error(`Spotify API failed: ${response.status} ${path}`);
    throw new HttpError(502, "spotify_api_failed");
  }
  return response.json();
}

async function refreshTokenIfNeeded(session) {
  if (!session.expiresAt || session.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) return;
  if (!session.refreshToken) throw new HttpError(401, "spotify_reauth_required");
  // Parallel requests share one refresh.
  session.refreshing ||= refreshToken(session).finally(() => {
    delete session.refreshing;
  });
  await session.refreshing;
}

async function refreshToken(session) {
  const response = await requestToken({ grant_type: "refresh_token", refresh_token: session.refreshToken });
  if (!response.ok) {
    delete session.accessToken;
    delete session.refreshToken;
    throw new HttpError(401, "spotify_reauth_required");
  }
  const token = await response.json();
  session.accessToken = token.access_token;
  session.expiresAt = expiryTime(token);
  if (token.refresh_token) session.refreshToken = token.refresh_token;
}

// The web server proves itself with its secret, apps only name themselves
// (PKCE proves the login instead).
function requestToken(form) {
  const body = new URLSearchParams(form);
  const headers = { "Content-Type": "application/x-www-form-urlencoded" };
  if (SPOTIFY_CLIENT_SECRET) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${SPOTIFY_CLIENT_SECRET}`).toString("base64")}`;
  } else {
    body.set("client_id", clientId);
  }
  return fetch(`${SPOTIFY_ACCOUNTS_URL}/api/token`, {
    method: "POST",
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    headers,
    body
  });
}

function expiryTime(token) {
  return Date.now() + token.expires_in * 1000;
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
