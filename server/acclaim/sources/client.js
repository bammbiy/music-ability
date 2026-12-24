// HTTP client shared by all sources: spaces requests per host, backs off when
// a host asks for it, and names the source in every error.

const FETCH_TIMEOUT_MS = 12000;
const MAX_RETRIES = 4;
const MAX_RETRY_WAIT_MS = 30_000;
const DEFAULT_INTERVAL_MS = 500;

// Minimum spacing between requests per host, from each API's published limits.
const HOST_INTERVAL_MS = {
  "musicbrainz.org": 1100,
  "query.wikidata.org": 500,
  "en.wikipedia.org": 200,
  "api.listenbrainz.org": 500,
  "api.discogs.com": 1100,
  "ws.audioscrobbler.com": 250
};

// Shared by all clients, because the limits apply to this machine as a whole.
const hostQueues = new Map();

class SourceError extends Error {
  constructor(source, message) {
    super(`${source}: ${message}`);
    this.source = source;
  }
}

// Returns getJson(source, url, options), which answers null for a 404.
// pace scales the waiting time between requests; tests with a mocked fetch use 0.
export function createClient({ contact, pace = 1 }) {
  const userAgent = `MusicAbility/0.1 ( ${contact || "https://github.com/bammbiy/music-ability"} )`;

  return async function getJson(source, url, { headers, json } = {}) {
    const host = new URL(url).hostname;
    const request = {
      headers: { "User-Agent": userAgent, Accept: "application/json", ...headers },
      ...(json && { method: "POST", body: JSON.stringify(json) })
    };
    if (json) request.headers["Content-Type"] = "application/json";

    for (let attempt = 0; ; attempt += 1) {
      await waitTurn(host, pace);
      const response = await fetch(url, { ...request, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        .catch((error) => { throw new SourceError(source, `network ${error.name}`); });
      if (response.status === 404) return null;
      if (response.ok) return response.json();

      // 503/429 mean "slow down" (MusicBrainz answers 503 when over its rate limit).
      const waitMs = [429, 503].includes(response.status) && attempt < MAX_RETRIES ? retryWait(response, attempt) : Infinity;
      // A long Retry-After means stop for now; the item is retried later.
      if (waitMs > MAX_RETRY_WAIT_MS) throw new SourceError(source, `http ${response.status}`);
      // Hold back every request to this host, not only this one.
      holdHost(host, waitMs * pace);
    }
  };
}

function retryWait(response, attempt) {
  const retryAfter = Number(response.headers.get("retry-after"));
  return retryAfter > 0 ? retryAfter * 1000 : 2000 * (attempt + 1);
}

// Resolves when the host's earlier requests have been spaced out.
function waitTurn(host, pace) {
  const turn = hostQueues.get(host) || Promise.resolve();
  holdHost(host, (HOST_INTERVAL_MS[host] ?? DEFAULT_INTERVAL_MS) * pace);
  return turn;
}

function holdHost(host, ms) {
  const previous = hostQueues.get(host) || Promise.resolve();
  hostQueues.set(host, previous.then(() => new Promise((resolve) => setTimeout(resolve, ms))));
}
