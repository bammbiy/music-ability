// Discogs (optional, DISCOGS_TOKEN): community rating of the main release.

import { normalizeKey } from "../keys.js";

const API = "https://api.discogs.com";

export function createDiscogs(getJson, token) {
  const get = (path) => getJson("discogs", `${API}/${path}`, { headers: { Authorization: `Discogs token=${token}` } });

  return async function discogs(artist, album) {
    const query = `artist=${encodeURIComponent(artist)}&release_title=${encodeURIComponent(album)}`;
    const search = await get(`database/search?type=master&per_page=5&${query}`);
    const match = (search?.results || []).find((result) => {
      // "Artist - Title"
      const [, title = ""] = String(result.title || "").split(/\s+-\s+(.+)/);
      return normalizeKey(title) === normalizeKey(album);
    });
    if (!match) return null;

    const master = await get(`masters/${match.id}`);
    if (!master?.main_release) return null;
    const release = await get(`releases/${master.main_release}`);
    const { average, count = 0 } = release?.community?.rating || {};
    return { rating: Number.isFinite(average) && count > 0 ? average * 20 : null, votes: count };
  };
}
