// Collects what open or official music data APIs know about one album or
// artist. Only documented APIs are used: no scraping of sites whose terms
// forbid automated access. Each API has its own file in sources/.

import { createClient } from "./sources/client.js";
import { createDiscogs } from "./sources/discogs.js";
import { createLastfm } from "./sources/lastfm.js";
import { createListenBrainz } from "./sources/listenbrainz.js";
import { createMusicBrainz } from "./sources/musicbrainz.js";
import { createWikidata } from "./sources/wikidata.js";
import { createWikipedia } from "./sources/wikipedia.js";

export function createSources({ contact, discogsToken, lastfmKey, pace } = {}) {
  const getJson = createClient({ contact, pace });
  const musicbrainz = createMusicBrainz(getJson);
  const wikidata = createWikidata(getJson);
  const wikipedia = createWikipedia(getJson);
  const listenbrainz = createListenBrainz(getJson);
  // Sources that search by name and need a key.
  const keyed = {
    ...(discogsToken && { discogs: createDiscogs(getJson, discogsToken) }),
    ...(lastfmKey && { lastfm: createLastfm(getJson, lastfmKey) })
  };

  // Genres and listener count for one artist. Spotify stopped returning
  // popularity (and batch artist lookups) to small apps in February 2026 and
  // Apple Music never had it, so these fill the gaps.
  async function collectArtist({ key, artist, album }) {
    const record = { key, artist, genres: [], listeners: null };
    try {
      const found = await musicbrainz.findArtist(artist, album);
      if (!found) return { status: "not_found", record };
      Object.assign(record, found);
    } catch (error) {
      return { status: "error", record, error: error.message };
    }
    try {
      record.listeners = (await listenbrainz.artist(record.mbid))?.users ?? null;
    } catch (error) {
      return { status: "ok", partial: true, record, error: error.message };
    }
    return { status: "ok", record };
  }

  // Everything available for one album. A failure in one source does not throw
  // away what the others returned.
  async function collect({ key, artist, album }) {
    const record = { key, artist, album, critics: [], sources: [] };
    const errors = [];
    const attempt = async (task) => {
      try {
        return await task();
      } catch (error) {
        errors.push(error.message);
        return null;
      }
    };

    const match = await attempt(() => musicbrainz.findAlbum(artist, album));
    // "partial" means a source that goes by the MusicBrainz ID failed (for
    // example a blocked host), so the album is retried sooner instead of being
    // cached for a month.
    let partial = false;
    if (match) {
      const { mbid, releaseDate, ...rating } = match;
      Object.assign(record, { mbid, releaseDate, musicbrainz: rating });
      record.sources.push("musicbrainz");
      await addById(record, attempt);
      partial = errors.length > 0;
    }

    for (const [name, search] of Object.entries(keyed)) {
      const result = await attempt(() => search(artist, album));
      if (!result) continue;
      record[name] = result;
      record.sources.push(name);
    }

    const error = errors.join("; ");
    if (record.sources.length) return { status: "ok", partial, record, error: partial ? error : undefined };
    return errors.length ? { status: "error", record, error } : { status: "not_found", record };
  }

  // Adds what the sources keyed by the MusicBrainz album ID know.
  async function addById(record, attempt) {
    const critics = await attempt(() => wikidata.critics(record.mbid));
    if (critics?.length) {
      record.critics = critics;
      record.sources.push("wikidata");
    }

    const profile = await attempt(() => wikidata.profile(record.mbid));
    if (profile) {
      const { enwiki, ...recognition } = profile;
      record.recognition = recognition;
      if (enwiki) {
        record.wikipedia = { title: enwiki };
        const reviews = await attempt(() => wikipedia.critics(enwiki));
        if (reviews?.length) {
          record.critics = mergeCritics(record.critics, reviews);
          record.sources.push("wikipedia");
        }
      }
    }

    const listens = await attempt(() => listenbrainz.album(record.mbid));
    if (listens) {
      record.listenbrainz = listens;
      record.sources.push("listenbrainz");
    }
  }

  return { collect, collectArtist, enabled: { discogs: Boolean(discogsToken), lastfm: Boolean(lastfmKey) } };
}

// Wikidata and Wikipedia often list the same outlet; keep one score per outlet.
function mergeCritics(primary, secondary) {
  const seen = new Set(primary.map((review) => review.source));
  return [...primary, ...secondary.filter((review) => !seen.has(review.source))];
}
