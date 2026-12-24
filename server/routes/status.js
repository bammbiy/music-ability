import { acclaim } from "../analysis-service.js";
import { APP_MODE, APPLE_DEVELOPER_TOKEN, SPOTIFY_REDIRECT_URI } from "../config.js";
import { sendJson } from "../http/messages.js";
import { spotifyConfigured } from "../providers/spotify.js";
import { checkDatabase, getAlbumCacheStats } from "../store.js";

// For the deploy platform's health check. Says nothing about configuration.
export function health(req, res) {
  let ok = false;
  try {
    ok = checkDatabase();
  } catch (error) {
    console.error("health check failed", error);
  }
  sendJson(res, { ok }, ok ? 200 : 503);
}

export function status(req, res) {
  sendJson(res, {
    spotifyConfigured: spotifyConfigured(),
    app: APP_MODE || null,
    spotifyRedirectUri: APP_MODE ? SPOTIFY_REDIRECT_URI : null,
    appleConfigured: Boolean(APPLE_DEVELOPER_TOKEN),
    appleDeveloperToken: APPLE_DEVELOPER_TOKEN || null
  });
}

export function acclaimStatus(req, res) {
  sendJson(res, { ...acclaim.status(), cache: getAlbumCacheStats(), calibration: acclaim.calibration() });
}
