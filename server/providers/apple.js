// Apple Music listening data, read with the user's MusicKit token.

import { APPLE_API_URL, APPLE_DEVELOPER_TOKEN, EXTERNAL_FETCH_TIMEOUT_MS } from "../config.js";
import { HttpError } from "../http/messages.js";

export async function fetchAppleDataset(musicUserToken) {
  const response = await fetch(`${APPLE_API_URL}/v1/me/recent/played/tracks?limit=30`, {
    signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${APPLE_DEVELOPER_TOKEN}`,
      "Music-User-Token": musicUserToken
    }
  });
  if (!response.ok) {
    throw new HttpError([401, 403].includes(response.status) ? 401 : 502, "apple_api_failed");
  }

  const { data } = await response.json();
  const tracks = (data || []).filter((resource) => resource.type === "songs").map(normalizeSong);
  return {
    source: "apple",
    provider: "apple",
    generatedAt: new Date().toISOString(),
    // Apple gives one artist name per song, so the name is the only identity.
    artists: [...new Map(tracks.map(({ artists: [artist] }) => [artist.name, artist])).values()],
    tracks
  };
}

function normalizeSong({ id, attributes = {} }) {
  return {
    id,
    name: attributes.name || "Unknown track",
    album: attributes.albumName || "",
    image: attributes.artwork?.url?.replace("{w}", "300").replace("{h}", "300") || null,
    popularity: null,
    releaseDate: attributes.releaseDate || "",
    durationMs: attributes.durationInMillis || 0,
    artists: [{
      id: attributes.artistName || "unknown",
      name: attributes.artistName || "Unknown artist",
      genres: attributes.genreNames || [],
      popularity: null,
      image: null
    }]
  };
}
