// The listening metrics: each takes tracks or genre weights and returns 0-100,
// or null when the data for it is missing.

import { albumKey } from "../acclaim/keys.js";
import { clamp, sum } from "../math.js";
import { splitSubKey } from "./genre-tally.js";
import { isSpecificSub } from "./genres.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_RELEASE_WINDOW_DAYS = 180;
// This share of listening on new releases scores 100.
const NEW_RELEASE_TARGET_SHARE = 0.4;
const POPULARITY_MIN_COVERAGE = 0.5;
// Even spread across this many groups scores 100.
const CHANNEL_TARGET = 6;
const SUB_TARGET = 12;
const TAG_TARGET = 20;
const SPECIFIC_SUB_TARGET = 8;
const ALBUM_TARGET = 20;

// Broad channels carry the most weight; sub-genres add spread inside a channel
// (indie rock and art rock count as more varied than indie rock alone).
export function diversityScore(bucketWeights, subWeights, genreWeights) {
  // No genre data at all: leave the metric out instead of scoring it 0.
  if (!bucketWeights.size) return null;
  const channels = spreadScore([...bucketWeights.values()], CHANNEL_TARGET);
  const subs = spreadScore([...subWeights.values()], SUB_TARGET);
  const tags = spreadScore([...genreWeights.values()], TAG_TARGET);
  return Math.round(channels * 0.45 + subs * 0.25 + tags * 0.3);
}

// Specific sub-genres (not catch-alls like "Pop") and how many different albums
// the tracks come from. Null without genre data.
export function depthScore(tracks, subWeights) {
  if (!subWeights.size) return null;
  const specific = [...subWeights.keys()].filter((key) => isSpecificSub(splitSubKey(key).sub)).length;
  const albums = new Set(tracks.map((track) => track.album).filter(Boolean)).size;
  const albumPart = Math.min(100, (albums / clamp(tracks.length, 10, ALBUM_TARGET)) * 100);
  return Math.round(Math.min(100, (specific / SPECIFIC_SUB_TARGET) * 100) * 0.6 + albumPart * 0.4);
}

export function discoveryScore(tracks, mainstream) {
  // "Lesser known" cannot be judged without popularity data.
  if (mainstream === null) return null;
  const uniqueArtists = new Set(tracks.flatMap((track) => (track.artists || []).map((artist) => artist.name))).size;
  const artistPart = Math.min(100, (uniqueArtists / clamp(tracks.length / 2, 8, 25)) * 100);
  return Math.round(clamp(artistPart * 0.55 + (100 - mainstream) * 0.45));
}

// Average popularity of the tracks, or of their main artist where the service
// gives no track popularity. Null when too few tracks have either.
export function mainstreamScore(tracks) {
  const known = tracks
    .map((track) => (Number.isFinite(track.popularity) ? track.popularity : track.artists?.[0]?.popularity))
    .filter(Number.isFinite);
  if (!known.length || known.length < tracks.length * POPULARITY_MIN_COVERAGE) return null;
  return Math.round(sum(known) / known.length);
}

export function concentrationScore(artistWeights) {
  const values = [...artistWeights.values()];
  if (values.length < 2) return values.length === 1 ? 25 : 50;
  const total = sum(values) || 1;
  const topShare = Math.max(...values) / total;
  return Math.round(clamp(100 - topShare * 100));
}

// Streaming services date a remaster or reissue by its new release. Use the
// album's first release when MusicBrainz knows an earlier one.
export function withOriginalDates(tracks, acclaim) {
  if (!acclaim?.summaries?.size) return tracks;
  return tracks.map((track) => {
    const original = acclaim.summaries.get(albumKey(track.artists?.[0]?.name, track.album))?.releaseDate;
    const first = parseReleaseDate(original);
    const listed = parseReleaseDate(track.releaseDate);
    return first !== null && (listed === null || first < listed) ? { ...track, releaseDate: original } : track;
  });
}

// How much of the listening is music released in the last six months.
export function newReleaseScore(tracks, generatedAt) {
  const now = Date.parse(generatedAt) || Date.now();
  let dated = 0;
  let fresh = 0;
  tracks.forEach((track, index) => {
    const released = parseReleaseDate(track.releaseDate);
    if (!released) return;
    const weight = tracks.length - index;
    dated += weight;
    const ageDays = (now - released) / DAY_MS;
    if (ageDays >= -7 && ageDays <= NEW_RELEASE_WINDOW_DAYS) fresh += weight;
  });
  if (!dated) return null;
  return Math.round(clamp((fresh / dated / NEW_RELEASE_TARGET_SHARE) * 100));
}

// 0 when everything is in one group, 100 when listening is spread as evenly
// as `target` equal groups. A fixed target matters: dividing by the number of
// groups present would give two even genres 100 and eight uneven ones less.
function spreadScore(values, target) {
  const total = sum(values);
  if (!total) return 0;
  const entropy = -sum(values.filter((value) => value > 0).map((value) => (value / total) * Math.log2(value / total)));
  return clamp((entropy / Math.log2(target)) * 100);
}

function parseReleaseDate(value) {
  const text = String(value || "");
  if (!/^\d{4}/.test(text)) return null;
  // Year-only or year-month dates are treated as the middle of that period.
  const normalized = text.length === 4 ? `${text}-07-01` : text.length === 7 ? `${text}-15` : text;
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? time : null;
}
