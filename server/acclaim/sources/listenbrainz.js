// ListenBrainz: how many people played an album or artist (open data, no key).

export function createListenBrainz(getJson) {
  async function popularity(kind, mbid) {
    const field = kind.replace("-", "_");
    const data = await getJson("listenbrainz", `https://api.listenbrainz.org/1/popularity/${kind}`, { json: { [`${field}_mbids`]: [mbid] } });
    const entry = Array.isArray(data) ? data.find((item) => item[`${field}_mbid`] === mbid) : null;
    if (!Number.isFinite(entry?.total_user_count)) return null;
    return { listens: entry.total_listen_count || 0, users: entry.total_user_count };
  }

  return {
    album: (mbid) => popularity("release-group", mbid),
    artist: (mbid) => popularity("artist", mbid)
  };
}
