// Combines what the sources say about one album into a 0-100 estimate and how
// much to trust it. Pure functions only.

import { clamp, logScale, round1, sum } from "../math.js";
import { outletWeight } from "./outlets.js";

const PRIOR_MEAN = 70;
const PRIOR_VOTES = 10;
const CALIBRATION_PRIOR = 10;

// Evidence weights. Each signal estimates how well regarded an album is and
// carries a weight for how much that estimate can be trusted. Critics and
// awards are direct judgments of quality; community ratings count by number of
// votes; how widely the album is documented and how many people play it say
// more about attention than quality, so they only nudge the estimate.
const EVIDENCE_WEIGHTS = {
  criticBase: 1,
  criticPerExtraOutlet: 0.4,
  criticMax: 3,
  audienceMax: 1.5,
  audienceHalfVotes: 20,
  awardWin: 0.75,
  awardWinMax: 1.5,
  nomination: 0.3,
  nominationMax: 0.8,
  notability: 0.25,
  popularity: 0.15
};

// How much total weight equals 50% confidence.
const CONFIDENCE_HALF_WEIGHT = 1.5;
// Signals that judge quality. The others only show attention.
const DIRECT_EVIDENCE = new Set(["critic", "audience", "members", "awards", "nominations"]);

// Shrinks averages with few votes toward the prior so that one 5-star vote
// does not outrank thousands of 4.5-star votes.
export function shrinkRating(percent, votes, priorMean = PRIOR_MEAN, priorVotes = PRIOR_VOTES) {
  if (!Number.isFinite(percent)) return null;
  const count = Math.max(0, Number(votes) || 0);
  return round1((count * percent + priorVotes * priorMean) / (count + priorVotes));
}

// Last.fm listeners, 1k to 5M.
export function popularityFromListeners(listeners) {
  return logScale(listeners, 1_000, 5_000_000);
}

// ListenBrainz listeners, 100 to 50k. Checked in December 2026 against
// scripts/reference-albums.json: niche albums have 200 to 1,500 listeners
// there, worldwide hits 13,000 and up.
function popularityFromListenBrainz(users) {
  return logScale(users, 100, 50_000);
}

// Learns how lenient each outlet is by comparing it with the average of all
// outlets on the same albums. An outlet's plain average would not work: people
// mostly look up good albums, so a high average can mean good albums, not easy
// grading.
export function learnSourceCalibration(records, minSamples = 20) {
  const gaps = new Map();
  for (const record of records) {
    const reviews = (record.critics || []).filter((review) => Number.isFinite(review.score));
    if (reviews.length < 2) continue;
    const consensus = sum(reviews.map((review) => review.score)) / reviews.length;
    for (const review of reviews) {
      const list = gaps.get(review.source) || [];
      list.push(review.score - consensus);
      gaps.set(review.source, list);
    }
  }

  const calibration = {};
  for (const [source, list] of gaps) {
    if (list.length < minSamples) continue;
    const mean = sum(list) / list.length;
    // Few albums in common: trust the measured gap less.
    calibration[source] = { offset: round1((mean * list.length) / (list.length + CALIBRATION_PRIOR)), samples: list.length };
  }
  return calibration;
}

export function calibrateScore(source, score, calibration = {}) {
  const stats = calibration[source];
  return stats ? clamp(round1(score - stats.offset)) : score;
}

// `community` is { average (1-10), votes } from Music Ability users, if any.
export function summarizeAlbum(record, calibration = {}, community = null) {
  const critics = (record.critics || []).filter((review) => Number.isFinite(review.score));
  const criticScore = criticAverage(critics, calibration);
  const { audienceScore, audienceVotes } = audienceAverage([record.musicbrainz, record.discogs]);
  const popularity = popularityFromListeners(record.lastfm?.listeners) ?? popularityFromListenBrainz(record.listenbrainz?.users);
  const { awards = [], nominations = [], sitelinks = 0 } = record.recognition || {};
  const communityVotes = community?.votes || 0;
  const communityScore = communityVotes > 0 ? shrinkRating(community.average * 10, communityVotes) : null;

  const { qualityScore, confidence, qualityBasis } = combineEvidence({
    criticScore,
    criticCount: critics.length,
    audienceScore,
    audienceVotes,
    communityScore,
    communityVotes,
    awards: awards.length,
    nominations: nominations.length,
    sitelinks,
    popularity
  });

  return {
    key: record.key,
    artist: record.artist,
    album: record.album,
    releaseDate: record.releaseDate || "",
    genres: record.musicbrainz?.genres || [],
    criticScore,
    criticCount: critics.length,
    critics: critics.map((review) => ({ source: review.source, label: review.label || review.source, raw: review.raw, score: review.score, via: review.via || "wikidata" })),
    audienceScore,
    audienceVotes,
    communityAverage: communityVotes > 0 ? round1(community.average) : null,
    communityVotes,
    awards,
    nominations,
    sitelinks,
    wikipedia: record.wikipedia?.title || "",
    qualityScore,
    qualityBasis,
    confidence,
    popularity
  };
}

function criticAverage(reviews, calibration) {
  if (!reviews.length) return null;
  const weights = reviews.map((review) => outletWeight(review.source));
  return round1(sum(reviews.map((review, index) => calibrateScore(review.source, review.score, calibration) * weights[index])) / sum(weights));
}

function audienceAverage(ratings) {
  const rated = ratings.filter((entry) => Number.isFinite(entry?.rating));
  return {
    audienceScore: rated.length ? round1(sum(rated.map((entry) => shrinkRating(entry.rating, entry.votes))) / rated.length) : null,
    audienceVotes: sum(rated.map((entry) => entry.votes || 0))
  };
}

export function combineEvidence({ criticScore, criticCount = 0, audienceScore, audienceVotes = 0, communityScore = null, communityVotes = 0, awards = 0, nominations = 0, sitelinks = 0, popularity = null }) {
  const w = EVIDENCE_WEIGHTS;
  const evidence = [];
  if (Number.isFinite(criticScore)) {
    evidence.push({ kind: "critic", score: criticScore, weight: Math.min(w.criticMax, w.criticBase + w.criticPerExtraOutlet * Math.max(0, criticCount - 1)) });
  }
  if (Number.isFinite(audienceScore) && audienceVotes > 0) {
    evidence.push({ kind: "audience", score: audienceScore, weight: (w.audienceMax * audienceVotes) / (audienceVotes + w.audienceHalfVotes) });
  }
  // Music Ability users: same shape as other community ratings.
  if (Number.isFinite(communityScore) && communityVotes > 0) {
    evidence.push({ kind: "members", score: communityScore, weight: (w.audienceMax * communityVotes) / (communityVotes + w.audienceHalfVotes) });
  }
  if (awards > 0) evidence.push({ kind: "awards", score: 90, weight: Math.min(w.awardWinMax, w.awardWin * awards) });
  if (nominations > 0) evidence.push({ kind: "nominations", score: 82, weight: Math.min(w.nominationMax, w.nomination * nominations) });
  if (sitelinks >= 5) evidence.push({ kind: "notability", score: clamp(64 + 8 * Math.log10(sitelinks)), weight: w.notability });
  if (Number.isFinite(popularity)) evidence.push({ kind: "popularity", score: 66 + popularity * 0.08, weight: w.popularity });

  const totalWeight = sum(evidence.map((item) => item.weight));
  const direct = evidence.filter((item) => DIRECT_EVIDENCE.has(item.kind));
  if (!direct.length) {
    return { qualityScore: null, confidence: 0, qualityBasis: null, evidence: evidence.map(roundEvidence) };
  }
  const qualityScore = round1(sum(evidence.map((item) => item.score * item.weight)) / totalWeight);
  const confidence = Math.round((totalWeight / (totalWeight + CONFIDENCE_HALF_WEIGHT)) * 100) / 100;
  const strongest = [...direct].sort((a, b) => b.weight - a.weight)[0];
  const qualityBasis = strongest.kind === "nominations" ? "awards" : strongest.kind;
  return { qualityScore, confidence, qualityBasis, evidence: evidence.map(roundEvidence) };
}

function roundEvidence(item) {
  return { kind: item.kind, score: round1(item.score), weight: Math.round(item.weight * 100) / 100 };
}
