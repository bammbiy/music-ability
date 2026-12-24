// Last.fm (optional, LASTFM_API_KEY): listener and play counts.

export function createLastfm(getJson, apiKey) {
  return async function lastfm(artist, album) {
    const query = new URLSearchParams({ method: "album.getinfo", artist, album, autocorrect: "1", api_key: apiKey, format: "json" });
    const data = await getJson("lastfm", `https://ws.audioscrobbler.com/2.0/?${query}`);
    if (!data?.album) return null;
    return {
      listeners: Number(data.album.listeners) || 0,
      playcount: Number(data.album.playcount) || 0
    };
  };
}
