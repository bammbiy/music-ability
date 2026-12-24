import { analyzeDemo, analyzeLastDataset, analyzeNewDataset, hasFreshDataset } from "../analysis-service.js";
import { APPLE_DEVELOPER_TOKEN } from "../config.js";
import { HttpError, readJson, sendJson } from "../http/messages.js";
import { hashProviderAccount } from "../identity.js";
import { searchMedia } from "../media.js";
import { fetchAppleDataset } from "../providers/apple.js";
import { fetchSpotifyDataset } from "../providers/spotify.js";
import { getOrCreateAppleDeviceId, getOrCreateSession, getSession } from "../sessions.js";
import { hasConsent } from "../store.js";

const DEFAULT_MEDIA_QUERY = "new music";

export async function analysis(req, res, url) {
  const session = getSession(req);
  const loggedIn = session?.accessToken || session?.lastDataset;
  if (!loggedIn || url.searchParams.get("demo") === "1") return sendJson(res, analyzeDemo());

  // Follow-up polls while album scores are collected.
  if (url.searchParams.get("cached") === "1" && hasFreshDataset(session)) {
    return sendJson(res, analyzeLastDataset(session));
  }

  if (!session.accessToken) throw new HttpError(401, "spotify_reauth_required");
  sendJson(res, analyzeNewDataset(session, await fetchSpotifyDataset(session)));
}

export async function appleAnalysis(req, res) {
  if (!APPLE_DEVELOPER_TOKEN) throw new HttpError(503, "apple_not_configured");
  const musicUserToken = String((await readJson(req)).musicUserToken || "").trim();
  if (!musicUserToken || musicUserToken.length > 4096) throw new HttpError(400, "music_user_token_required");

  const dataset = await fetchAppleDataset(musicUserToken);
  const session = getOrCreateSession(req, res);
  const userId = hashProviderAccount("apple", getOrCreateAppleDeviceId(req, res));
  if (session.userId !== userId) {
    // Consent is tied to one provider account; never carry it over to a different one.
    session.userId = userId;
    session.analysisConsent = hasConsent(userId);
  }
  session.provider = "apple";
  sendJson(res, analyzeNewDataset(session, dataset));
}

export async function media(req, res, url) {
  const query = (url.searchParams.get("q") || "").trim().slice(0, 120) || DEFAULT_MEDIA_QUERY;
  sendJson(res, await searchMedia(query));
}
