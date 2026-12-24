// Adds up genres into channels and sub-genres, weighted by how much each
// track is played.

import { classifyGenre } from "./genres.js";

const SEPARATOR = "\u0000";

function subKey(channel, sub) {
  return `${channel}${SEPARATOR}${sub}`;
}

export function splitSubKey(key) {
  const [channel, sub] = key.split(SEPARATOR);
  return { channel, sub };
}

// Adds up genres over artist lists ordered from most to least played.
export function tallyGenres(artistLists, { ranked = true } = {}) {
  const genreWeights = new Map();
  const bucketWeights = new Map();
  // By subKey(). The tags behind each sub-genre are kept for the tooltip.
  const subWeights = new Map();
  const subTags = new Map();
  let covered = 0;
  const addGenre = (genre, weight) => {
    const { channel, sub } = classifyGenre(genre);
    const key = subKey(channel, sub);
    genreWeights.set(genre, (genreWeights.get(genre) || 0) + weight);
    bucketWeights.set(channel, (bucketWeights.get(channel) || 0) + weight);
    subWeights.set(key, (subWeights.get(key) || 0) + weight);
    if (!subTags.has(key)) subTags.set(key, new Map());
    subTags.get(key).set(genre, (subTags.get(key).get(genre) || 0) + weight);
  };
  artistLists.forEach((artistList, index) => {
    // One track carries the same weight however many artists or tags it has.
    const weight = ranked ? artistLists.length - index : 1;
    const tagged = artistList.map((artist) => (artist.genres || []).filter((genre) => classifyGenre(genre))).filter((list) => list.length);
    if (tagged.length) covered += 1;
    for (const list of tagged) {
      for (const genre of list) addGenre(genre, weight / tagged.length / list.length);
    }
  });
  return { genreWeights, bucketWeights, subWeights, subTags, covered };
}

// [{ name, value }] from a Map of weights, biggest first.
export function rankMap(map) {
  return [...map].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}
