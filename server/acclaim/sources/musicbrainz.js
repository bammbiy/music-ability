// MusicBrainz: which album or artist a name means (MBID), release dates,
// community ratings, genres.

import { normalizeKey } from "../keys.js";
import { bestTitleMatch, exactArtists, pickArtist, searchTitle } from "../match.js";

const API = "https://musicbrainz.org/ws/2";
const ARTIST_CACHE_TTL_MS = 60 * 60 * 1000;
const ARTIST_CACHE_MAX = 500;
const PAGE_SIZE = 100;
const MAX_BROWSE_PAGES = 3;
const MAX_ALBUM_GENRES = 8;
const MAX_ARTIST_GENRES = 6;
const MIN_SEARCH_SCORE = 85;

export function createMusicBrainz(getJson) {
  const get = (path) => getJson("musicbrainz", `${API}/${path}`);
  // Artist ID and release-group list per artist, reused across that artist's albums.
  const catalogs = new Map();

  async function findAlbum(artist, album) {
    const match = await searchAlbum(artist, album) || await findInCatalog(artist, album);
    if (!match) return null;

    const detail = await get(`release-group/${match.id}?fmt=json&inc=ratings+genres`);
    const rating = detail?.rating;
    return {
      mbid: match.id,
      releaseDate: match["first-release-date"] || "",
      rating: Number.isFinite(rating?.value) ? rating.value * 20 : null,
      votes: rating?.["votes-count"] || 0,
      genres: (detail?.genres || []).map((genre) => genre.name).slice(0, MAX_ALBUM_GENRES)
    };
  }

  // `album` is one the user played; it tells apart artists sharing a name.
  async function findArtist(artist, album) {
    const candidates = await searchArtists(artist);
    const namesakes = exactArtists(candidates, artist);
    const found = (namesakes.length > 1 && album && await artistByAlbum(namesakes, artist, album)) || pickArtist(candidates, artist);
    if (!found) return null;

    const detail = await get(`artist/${found.id}?fmt=json&inc=genres`);
    return {
      mbid: found.id,
      country: detail?.country || found.country || "",
      genres: (detail?.genres || [])
        .filter((genre) => genre.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, MAX_ARTIST_GENRES)
        .map((genre) => genre.name)
    };
  }

  async function searchAlbum(artist, album) {
    const query = `releasegroup:"${luceneEscape(searchTitle(album))}" AND artist:"${luceneEscape(artist)}"`;
    const result = await get(`release-group/?fmt=json&limit=5&query=${encodeURIComponent(query)}`);
    return pickReleaseGroup(result?.["release-groups"] || [], artist, album);
  }

  async function searchArtists(artist) {
    const name = luceneEscape(artist);
    const query = `artist:"${name}" OR alias:"${name}"`;
    const result = await get(`artist/?fmt=json&limit=5&query=${encodeURIComponent(query)}`);
    return result?.artists || [];
  }

  async function artistByAlbum(candidates, artist, album) {
    const group = await searchAlbum(artist, album);
    const ids = new Set((group?.["artist-credit"] || []).map((part) => part.artist?.id));
    return candidates.find((candidate) => ids.has(candidate.id)) || null;
  }

  // Fallback when the exact search misses. Streaming services often use a
  // romanized or English artist name while MusicBrainz credits the original
  // script (Fujii Kaze for 藤井風), and titles differ in form ("1st Album" vs
  // "1집"). Resolve the artist through its aliases, then fuzzy-match the title
  // against that artist's own releases only, which keeps false matches rare.
  async function findInCatalog(artist, album) {
    const catalog = await artistCatalog(artist);
    return catalog && bestTitleMatch(catalog.groups, album, [artist, ...catalog.names]);
  }

  async function artistCatalog(artist) {
    const key = normalizeKey(artist);
    const cached = catalogs.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const found = pickArtist(await searchArtists(artist), artist);
    const value = found && {
      names: [found.name, found["sort-name"], ...(found.aliases || []).map((alias) => alias.name)].filter(Boolean),
      groups: await releaseGroups(found.id)
    };
    if (catalogs.size >= ARTIST_CACHE_MAX) catalogs.delete(catalogs.keys().next().value);
    catalogs.set(key, { value, expiresAt: Date.now() + ARTIST_CACHE_TTL_MS });
    return value;
  }

  async function releaseGroups(artistId) {
    const groups = [];
    for (let page = 0; page < MAX_BROWSE_PAGES; page += 1) {
      const data = await get(`release-group?fmt=json&inc=aliases&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&type=album|ep|single&artist=${artistId}`);
      const batch = data?.["release-groups"] || [];
      groups.push(...batch);
      if (batch.length < PAGE_SIZE || groups.length >= (data["release-group-count"] ?? 0)) break;
    }
    return groups;
  }

  return { findAlbum, findArtist };
}

function pickReleaseGroup(groups, artist, album) {
  const wantAlbum = normalizeKey(album);
  const wantArtist = normalizeKey(artist);
  return groups.find((group) => {
    const credit = (group["artist-credit"] || []).map((part) => part.name || part.artist?.name || "").join(" ");
    return (group.score ?? 0) >= MIN_SEARCH_SCORE
      && normalizeKey(group.title) === wantAlbum
      && normalizeKey(credit).includes(wantArtist);
  }) || null;
}

function luceneEscape(value) {
  return String(value).replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, "\\$1");
}
