import { APP_MODE, SPOTIFY_REDIRECT_URI } from "../config.js";
import { HttpError, readJson, redirect, sendJson } from "../http/messages.js";
import { hashProviderAccount, safeEqual } from "../identity.js";
import { exchangeCode, fetchAccountId, fetchProfile, setSpotifyClientId, spotifyConfigured, startLogin } from "../providers/spotify.js";
import { createSession, deleteSession, getOrCreateSession, getSession } from "../sessions.js";
import { hasConsent } from "../store.js";

export function login(req, res) {
  if (!spotifyConfigured()) return redirect(res, "/?demo=1&missingSpotify=1");

  // Spotify only accepts 127.0.0.1 for local apps, not localhost. The session
  // cookie belongs to one host, so start on the host Spotify will return to.
  const callback = new URL(SPOTIFY_REDIRECT_URI);
  if (/^localhost(:|$)/.test(req.headers.host || "") && callback.hostname === "127.0.0.1") {
    return redirect(res, `${callback.origin}/login`);
  }

  const { url, state, codeVerifier } = startLogin();
  Object.assign(getOrCreateSession(req, res), { state, codeVerifier });
  redirect(res, url);
}

export async function loginCallback(req, res, url) {
  const session = getSession(req);
  // The desktop app logs in through the system browser, which does not have
  // the app window's session. Hand the answer to the app; its window opens
  // this address again (app=1) and the state check below happens there.
  if (APP_MODE === "desktop" && !session && url.searchParams.get("app") !== "1") {
    process.send?.({ type: "spotify-callback", search: url.search });
    return redirect(res, "/app-return.html");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const { state: expectedState, codeVerifier } = session || {};
  if (session) {
    // Each login attempt can be answered once.
    delete session.state;
    delete session.codeVerifier;
  }
  if (!code || !state || !expectedState || !safeEqual(state, expectedState)) {
    return redirect(res, "/?auth=failed");
  }

  const tokens = await exchangeCode(code, codeVerifier);
  if (!tokens) return redirect(res, "/?auth=token_failed");
  const accountId = await fetchAccountId(tokens.accessToken);
  const userId = accountId ? hashProviderAccount("spotify", accountId) : null;

  // Issue a fresh session id after login so a pre-login cookie cannot be reused (session fixation).
  deleteSession(session);
  // Returning users who consented before stay opted in.
  createSession(res, { ...tokens, userId, provider: "spotify", analysisConsent: hasConsent(userId) });
  redirect(res, "/dashboard.html");
}

export async function me(req, res) {
  const session = getSession(req);
  if (!session?.accessToken) return sendJson(res, { authenticated: false });

  const profile = await fetchProfile(session);
  sendJson(res, {
    authenticated: true,
    profile: {
      id: profile.id,
      displayName: profile.display_name,
      image: profile.images?.[0]?.url || null,
      country: profile.country
    }
  });
}

export async function saveSpotifyClient(req, res) {
  const clientId = String((await readJson(req)).clientId || "").trim();
  if (!/^[0-9a-f]{32}$/i.test(clientId)) throw new HttpError(400, "invalid_client_id");
  setSpotifyClientId(clientId);
  sendJson(res, { saved: true });
}
