// Analysis engine: turns a provider-neutral listening dataset into scores.
// Pure functions only; network and storage live elsewhere.

import { sum } from "../math.js";
import { acclaimMetrics, listenedAlbums } from "./acclaim-metrics.js";
import { rankMap, splitSubKey, tallyGenres } from "./genre-tally.js";
import {
  concentrationScore, depthScore, discoveryScore, diversityScore, mainstreamScore, newReleaseScore, withOriginalDates
} from "./metrics.js";

// Share of the final score per metric. Metrics without data (for example,
// critic scores that are still being collected) drop out and the rest are
// rescaled, so a missing source never drags the score down.
export const SCORE_WEIGHTS = {
  diversity: 0.22,
  detailDepth: 0.16,
  discovery: 0.16,
  concentration: 0.12,
  newReleaseSense: 0.09,
  criticTaste: 0.17,
  hiddenGems: 0.08
};

// Acclaim metrics reach their full share of the score at this confidence;
// below it their weight shrinks so thin evidence moves the score less.
const ACCLAIM_FULL_CONFIDENCE = 0.6;
// Below this share of the full weights there is no score: two or three leftover
// metrics can land anywhere, often near 100.
const MIN_SCORE_WEIGHT = 0.5;
const MIN_POPULATION = 30;

export function buildAnalysis(dataset, { acclaim = null, population = [] } = {}) {
  const { tracks = [], artists = [] } = dataset;
  let tally = tallyGenres(tracks.map((track) => track.artists || []));
  if (!tally.genreWeights.size) tally = tallyGenres(artists.map((artist) => [artist]), { ranked: false });
  const { genreWeights, bucketWeights, subWeights, subTags } = tally;
  const genres = rankMap(genreWeights);
  const buckets = rankMap(bucketWeights);

  const mainstream = mainstreamScore(tracks);
  const albumResult = acclaimMetrics(tracks, acclaim);
  const parts = {
    diversity: diversityScore(bucketWeights, subWeights, genreWeights),
    detailDepth: depthScore(tracks, subWeights),
    discovery: discoveryScore(tracks, mainstream),
    concentration: concentrationScore(weighArtists(tracks)),
    newReleaseSense: newReleaseScore(withOriginalDates(tracks, acclaim), dataset.generatedAt),
    criticTaste: albumResult.criticTaste,
    hiddenGems: albumResult.hiddenGems
  };
  const weights = weightsFor(parts, albumResult.confidence);
  const score = totalScore(parts, weights);

  return {
    source: dataset.source,
    generatedAt: dataset.generatedAt,
    score,
    // mainstream is shown but never scored: popularity is not quality.
    metrics: { ...parts, mainstream, label: scoreLabel(score) },
    weights: shownWeights(weights),
    percentile: score === null ? null : percentileOf(score, population),
    acclaim: albumResult.report,
    listenedAlbums: listenedAlbums(tracks, acclaim),
    buckets: withSubGenres(withPercent(buckets).slice(0, 8), subWeights, subTags),
    genres: withPercent(genres).slice(0, 12),
    topTracks: tracks.slice(0, 8).map((track) => ({
      name: track.name,
      artist: track.artists?.map((artist) => artist.name).join(", ") || ""
    })),
    summary: buildSummary(score, buckets, genres, parts.concentration, albumResult)
  };
}

// Where this score sits among everyone who consented to store results.
export function percentileOf(score, population) {
  if (!Array.isArray(population) || population.length < MIN_POPULATION) return null;
  const below = population.filter((value) => value < score).length;
  const equal = population.filter((value) => value === score).length;
  return Math.round(((below + equal / 2) / population.length) * 100);
}

// Tracks come most played first, so earlier ones count more.
function weighArtists(tracks) {
  const weights = new Map();
  tracks.forEach((track, index) => {
    for (const { name } of track.artists || []) weights.set(name, (weights.get(name) || 0) + tracks.length - index);
  });
  return weights;
}

// SCORE_WEIGHTS for the metrics that have data, with thin album evidence
// counting less.
function weightsFor(parts, albumConfidence) {
  const scale = Math.min(1, albumConfidence / ACCLAIM_FULL_CONFIDENCE);
  const table = { ...SCORE_WEIGHTS, criticTaste: SCORE_WEIGHTS.criticTaste * scale, hiddenGems: SCORE_WEIGHTS.hiddenGems * scale };
  return Object.fromEntries(Object.entries(table).filter(([key]) => Number.isFinite(parts[key])));
}

function totalScore(parts, weights) {
  const keys = Object.keys(weights);
  if (sum(keys.map((key) => SCORE_WEIGHTS[key])) < MIN_SCORE_WEIGHT) return null;
  return Math.round(sum(keys.map((key) => parts[key] * weights[key])) / sum(Object.values(weights)));
}

// Each metric's share of the score in percent, for the dashboard.
function shownWeights(weights) {
  const total = sum(Object.values(weights));
  return Object.fromEntries(Object.entries(weights).filter(([, weight]) => weight > 0).map(([key, weight]) => [key, Math.round((weight / total) * 100)]));
}

function withSubGenres(buckets, subWeights, subTags) {
  const total = sum([...subWeights.values()]) || 1;
  return buckets.map((bucket) => {
    const subs = [...subWeights]
      .filter(([key]) => splitSubKey(key).channel === bucket.name)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, value]) => ({
        name: splitSubKey(key).sub,
        percent: Math.round((value / total) * 100),
        tags: rankMap(subTags.get(key)).slice(0, 4).map((tag) => tag.name)
      }));
    return { ...bucket, subs };
  });
}

function withPercent(items) {
  const total = sum(items.map((item) => item.value)) || 1;
  return items.map((item) => ({ ...item, percent: Math.round((item.value / total) * 100) }));
}

function scoreLabel(score) {
  if (score === null) return "자료 부족";
  if (score >= 80) return "탐색형 리스너";
  if (score >= 60) return "균형형 리스너";
  if (score >= 40) return "취향 집중형 리스너";
  return "취향 발견 중";
}

function buildSummary(score, buckets, genres, concentration, albumResult) {
  const genreText = buckets.length
    ? `${buckets[0].name} 채널이 가장 크고, 세부적으로는 ${genres[0].name} 취향이 두드러져요.`
    : "아직 장르 정보가 없어서 장르 지표는 점수에서 뺐어요.";
  const stance = concentration >= 70 ? "여러 아티스트를 폭넓게 찾아 듣는 편이에요." : "좋아하는 아티스트를 깊게 파고드는 편이에요.";
  const critic = albumResult.report.status === "ready"
    ? ` 자주 듣는 앨범의 평단·청취자 평가는 평균 ${Math.round(albumResult.averageCritic)}점이에요.`
    : "";
  const scoreText = score === null
    ? "점수를 매길 만큼 자료가 모이지 않아서 총점은 아직 비워 뒀어요."
    : `점수 ${score}점은 음악 실력의 순위가 아니라 장르 다양성, 감상 깊이, 새 음악을 찾는 성향, 평단이 주목한 음악을 듣는 정도를 합친 값이에요.`;
  return `${genreText} ${stance}${critic} ${scoreText}`;
}
