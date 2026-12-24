// Every address the server answers. Anything else is a file in public/.

import { APP_MODE } from "./config.js";
import { HttpError, sendJson } from "./http/messages.js";
import { allowRequest, RETRY_AFTER_SECONDS } from "./http/rate-limit.js";
import { isSameOrigin, setSecurityHeaders } from "./http/security.js";
import { serveStatic } from "./http/static.js";
import { consent, disconnect, feedback, rateAlbum } from "./routes/account.js";
import { analysis, appleAnalysis, media } from "./routes/analysis.js";
import { login, loginCallback, me, saveSpotifyClient } from "./routes/auth.js";
import { acclaimStatus, health, status } from "./routes/status.js";

const ROUTES = {
  "/healthz": { GET: health },
  "/login": { GET: login },
  "/callback": { GET: loginCallback },
  "/api/status": { GET: status },
  "/api/me": { GET: me },
  "/api/analysis": { GET: analysis },
  "/api/acclaim/status": { GET: acclaimStatus },
  "/api/media": { GET: media },
  "/api/apple/analysis": { POST: appleAnalysis },
  "/api/consent": { POST: consent },
  "/api/ratings": { POST: rateAlbum },
  "/api/feedback": { POST: feedback },
  "/api/account/disconnect": { POST: disconnect },
  ...(APP_MODE ? { "/api/app/spotify-client": { POST: saveSpotifyClient } } : {})
};

export async function handleRequest(req, res) {
  setSecurityHeaders(res);
  // Everything is awaited so errors reach the catch below. Without it one bad
  // request would be an unhandled rejection and stop the whole server.
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "POST" && !isSameOrigin(req)) throw new HttpError(403, "forbidden_origin");
    if (!allowRequest(req, url.pathname)) {
      res.setHeader("Retry-After", String(RETRY_AFTER_SECONDS));
      throw new HttpError(429, "rate_limited");
    }

    const handler = findHandler(url.pathname, req.method);
    if (handler) await handler(req, res, url);
    else await serveStatic(res, url.pathname);
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, { error: error.code }, error.status);
      return;
    }
    console.error(error);
    sendJson(res, { error: "server_error" }, 500);
  }
}

function findHandler(pathname, method) {
  if (!Object.hasOwn(ROUTES, pathname)) return null;
  // Node drops the body of HEAD answers itself.
  return ROUTES[pathname][method === "HEAD" ? "GET" : method];
}
