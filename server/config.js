// Every setting the server reads from the environment, in one place.
// npm start loads .env first (node --env-file-if-exists).

const env = process.env;

export const PORT = Number(env.PORT || 3003);
// Empty means all interfaces (containers need that); the desktop app sets 127.0.0.1.
export const HOST = env.HOST || undefined;
export const IS_PRODUCTION = env.NODE_ENV === "production";
// "desktop" or "mobile" when this server runs inside an installed app for one
// person. Apps cannot keep a client secret, so they log in with PKCE.
export const APP_MODE = ["desktop", "mobile"].includes(env.APP_MODE) ? env.APP_MODE : "";

export const SESSION_SECRET = env.SESSION_SECRET || "";
export const USER_HASH_SECRET = env.USER_HASH_SECRET || "";

export const SPOTIFY_CLIENT_ID = env.SPOTIFY_CLIENT_ID || "";
export const SPOTIFY_CLIENT_SECRET = APP_MODE ? "" : env.SPOTIFY_CLIENT_SECRET || "";
export const SPOTIFY_REDIRECT_URI = env.SPOTIFY_REDIRECT_URI || `http://127.0.0.1:${PORT}/callback`;
export const APPLE_DEVELOPER_TOKEN = env.APPLE_MUSICKIT_DEVELOPER_TOKEN || "";
// Overridable only so integration tests can point at local fakes.
export const SPOTIFY_ACCOUNTS_URL = env.SPOTIFY_ACCOUNTS_URL || "https://accounts.spotify.com";
export const SPOTIFY_API_URL = env.SPOTIFY_API_URL || "https://api.spotify.com";
export const APPLE_API_URL = env.APPLE_API_URL || "https://api.music.apple.com";

export const YOUTUBE_API_KEY = env.YOUTUBE_API_KEY || "";
export const NEWS_RSS_URLS = parseList(env.NEWS_RSS_URLS);
export const SOCIAL_FEED_URLS = parseList(env.SOCIAL_FEED_URLS);

export const ACCLAIM = {
  enabled: env.ACCLAIM_ENABLED !== "0",
  contact: env.ACCLAIM_CONTACT || "",
  discogsToken: env.DISCOGS_TOKEN || "",
  lastfmKey: env.LASTFM_API_KEY || ""
};

export const COOKIE_SECURE = IS_PRODUCTION || SPOTIFY_REDIRECT_URI.startsWith("https://");
export const EXTERNAL_FETCH_TIMEOUT_MS = 8000;

function parseList(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean).slice(0, 20);
}
