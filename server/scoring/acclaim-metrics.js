// The part of the score that comes from how albums are regarded.

import { albumKey } from "../acclaim/keys.js";
import { clamp } from "../math.js";

const MIN_COVERAGE = 0.3;
const MIN_ALBUMS = 3;
const GEM_MIN_QUALITY = 78;
const GEM_MAX_POPULARITY = 45;
const GEM_MIN_CONFIDENCE = 0.4;
const RELIABLE_ALBUM_CONFIDENCE = 0.3;
const MAX_LISTED_ALBUMS = 20;
// Average quality that scores 0 and 100 for criticTaste.
const TASTE_RANGE = { low: 55, high: 88 };
// This share of trusted listening on hidden gems scores 100.
const GEM_TARGET_SHARE = 0.35;

// Acclaim metrics from album data. Each album uses its critic score, or its
// community rating when no critic score exists (qualityScore).
// criticTaste: rank-weighted average quality score of the albums listened to.
// hiddenGems: share of listening on highly rated albums that few people play.
export function acclaimMetrics(tracks, acclaim) {
  const empty = (status, extra = {}) => ({
    criticTaste: null,
    hiddenGems: null,
    averageCritic: null,
    confidence: 0,
    report: { status, coverage: 0, confidence: 0, credibility: "none", albumsTotal: acclaim?.total || 0, albumsWithData: 0, pending: acclaim?.pending || 0, evidence: emptyTotals(), albums: [], ...extra }
  });
  if (!acclaim || !acclaim.enabled) return empty("unavailable");

  const albums = new Map();
  let totalWeight = 0;
  let coveredWeight = 0;
  let trustWeight = 0;
  let qualitySum = 0;
  let gemWeight = 0;

  tracks.forEach((track, index) => {
    const weight = tracks.length - index;
    const artist = track.artists?.[0]?.name;
    const key = albumKey(artist, track.album);
    if (!key) return;
    totalWeight += weight;
    const summary = acclaim.summaries.get(key);
    if (!summary || !Number.isFinite(summary.qualityScore)) return;

    // Albums with more and stronger evidence count for more.
    const confidence = Number.isFinite(summary.confidence) ? summary.confidence : 0.5;
    const trusted = weight * confidence;
    coveredWeight += weight;
    trustWeight += trusted;
    qualitySum += summary.qualityScore * trusted;
    const popularity = Number.isFinite(summary.popularity) ? summary.popularity : track.popularity;
    const gem = summary.qualityScore >= GEM_MIN_QUALITY && confidence >= GEM_MIN_CONFIDENCE && Number.isFinite(popularity) && popularity < GEM_MAX_POPULARITY;
    if (gem) gemWeight += trusted;

    const entry = albums.get(key) || { ...summary, popularity: Number.isFinite(popularity) ? Math.round(popularity) : null, gem, weight: 0 };
    entry.weight += weight;
    albums.set(key, entry);
  });

  const coverage = totalWeight ? coveredWeight / totalWeight : 0;
  const confidence = totalWeight ? trustWeight / totalWeight : 0;
  const list = [...albums.values()].sort((a, b) => b.weight - a.weight);
  const reliableAlbums = list.filter((album) => album.confidence >= RELIABLE_ALBUM_CONFIDENCE).length;
  const base = {
    coverage: Math.round(coverage * 100),
    confidence: Math.round(confidence * 100),
    credibility: credibilityLevel(confidence),
    albumsTotal: acclaim.total,
    albumsWithData: albums.size,
    reliableAlbums,
    pending: acclaim.pending,
    evidence: evidenceTotals(list),
    albums: list.slice(0, 10).map(({ weight, key, ...album }) => album)
  };

  if (coverage < MIN_COVERAGE || reliableAlbums < MIN_ALBUMS) {
    const status = acclaim.pending ? "collecting" : acclaim.failed > (acclaim.total - albums.size) / 2 ? "unreachable" : "insufficient";
    return { ...empty(status), report: { status, ...base } };
  }

  const averageCritic = qualitySum / trustWeight;
  return {
    criticTaste: Math.round(clamp(((averageCritic - TASTE_RANGE.low) / (TASTE_RANGE.high - TASTE_RANGE.low)) * 100)),
    hiddenGems: Math.round(clamp((gemWeight / trustWeight / GEM_TARGET_SHARE) * 100)),
    averageCritic,
    confidence,
    report: { status: acclaim.pending ? "updating" : "ready", ...base }
  };
}

// Albums from the listening data, most played first, for the rating UI.
export function listenedAlbums(tracks, acclaim = null) {
  const albums = new Map();
  for (const track of tracks) {
    const artist = track.artists?.[0]?.name;
    const key = albumKey(artist, track.album);
    if (!key || albums.has(key)) continue;
    const summary = acclaim?.summaries?.get(key);
    const confidence = summary?.confidence ?? 0;
    albums.set(key, {
      key,
      artist,
      album: track.album,
      image: track.image || null,
      communityAverage: summary?.communityAverage ?? null,
      communityVotes: summary?.communityVotes ?? 0,
      confidence: Math.round(confidence * 100) / 100,
      // Little or no public evidence: user ratings help most here.
      needsRatings: Boolean(acclaim?.settled?.has(key)) && confidence < RELIABLE_ALBUM_CONFIDENCE
    });
    if (albums.size >= MAX_LISTED_ALBUMS) break;
  }
  return [...albums.values()];
}

function credibilityLevel(confidence) {
  if (confidence >= 0.55) return "high";
  if (confidence >= 0.35) return "medium";
  if (confidence > 0) return "low";
  return "none";
}

function emptyTotals() {
  return { criticReviews: 0, awards: 0, nominations: 0, votes: 0 };
}

function evidenceTotals(albums) {
  return albums.reduce((totals, album) => ({
    criticReviews: totals.criticReviews + (album.criticCount || 0),
    awards: totals.awards + (album.awards?.length || 0),
    nominations: totals.nominations + (album.nominations?.length || 0),
    votes: totals.votes + (album.audienceVotes || 0)
  }), emptyTotals());
}
