// Fills what the streaming service leaves out (genres, popularity) from open
// artist profiles. Pure functions; collection lives in sources.js.

import { localizeGenre } from "../genres.js";
import { albumKey, clamp, normalizeKey } from "./score.js";

// ListenBrainz artist listeners onto 0-100 (log scale).
export const ARTIST_LISTENERS_LOW = 100;
export const ARTIST_LISTENERS_HIGH = 500_000;
const MAX_LOOKUP_ARTISTS = 60;
const MAX_ALBUM_GENRES = 4;
const COUNTRY_TAG = { KR: "korean", JP: "japanese" };

export function popularityFromArtistListeners(listeners) {
  const count = Number(listeners);
  if (!Number.isFinite(count) || count <= 0) return null;
  const low = Math.log10(ARTIST_LISTENERS_LOW);
  return clamp(Math.round(((Math.log10(count) - low) / (Math.log10(ARTIST_LISTENERS_HIGH) - low)) * 100));
}

// Returns a copy of the dataset with missing genres and popularity filled in.
// Values the streaming service did give are never replaced. `summaries` are
// album records by album key, for artists without genres of their own.
export function fillFromProfiles(dataset, profiles, summaries = new Map()) {
  const filled = { genres: new Set(), popularity: new Set() };
  const albumGenres = new Map();
  for (const track of dataset.tracks || []) {
    const name = track.artists?.[0]?.name;
    const genres = summaries.get(albumKey(name, track.album))?.genres;
    if (genres?.length && !albumGenres.has(name)) albumGenres.set(name, genres.slice(0, MAX_ALBUM_GENRES));
  }
  const fill = (artist) => {
    const profile = profiles.get(normalizeKey(artist.name));
    if (!profile) return artist;
    const next = { ...artist };
    // Many Korean indie artists have no genre on MusicBrainz, only a country.
    // That still says which regional channel they belong to.
    const own = profile.genres?.length ? profile.genres : albumGenres.get(artist.name) || [];
    const genres = own.length ? own : [COUNTRY_TAG[profile.country]].filter(Boolean);
    if (!artist.genres?.length && genres.length) {
      next.genres = [...new Set(genres.map((genre) => localizeGenre(genre, profile.country)))];
      filled.genres.add(artist.name);
    }
    if (!Number.isFinite(artist.popularity)) {
      const popularity = popularityFromArtistListeners(profile.listeners);
      if (popularity !== null) {
        next.popularity = popularity;
        filled.popularity.add(artist.name);
      }
    }
    return next;
  };
  return {
    dataset: {
      ...dataset,
      artists: (dataset.artists || []).map(fill),
      tracks: (dataset.tracks || []).map((track) => ({ ...track, artists: (track.artists || []).map(fill) }))
    },
    genresFilled: filled.genres.size,
    popularityFilled: filled.popularity.size
  };
}

// Artists without genres in the shorter and longer listening periods. Takes
// turns between the periods so the lookup limit does not starve one of them.
export function artistsForTrend(dataset, known) {
  const [a = [], b = []] = Object.values(dataset.periods || {}).filter(Boolean);
  const tracks = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) tracks.push(...[a[i], b[i]].filter(Boolean));
  const skip = new Set(known.map((item) => item.artist));
  return artistsToFill({
    tracks: tracks.map((track) => ({ ...track, artists: (track.artists || []).filter((artist) => !artist.genres?.length && !skip.has(artist.name)) }))
  });
}

// Artists worth looking up: those the service left without genres or
// popularity, each with one album to tell namesakes apart.
export function artistsToFill(dataset) {
  const wanted = new Map();
  const add = (artist, album) => {
    if (!artist.name || wanted.has(artist.name)) return;
    if (artist.genres?.length && Number.isFinite(artist.popularity)) return;
    wanted.set(artist.name, { artist: artist.name, album });
  };
  for (const track of dataset.tracks || []) {
    for (const artist of track.artists || []) add(artist, track.album || "");
  }
  for (const artist of dataset.artists || []) add(artist, "");
  return [...wanted.values()].slice(0, MAX_LOOKUP_ARTISTS);
}
