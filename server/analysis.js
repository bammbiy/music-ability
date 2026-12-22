// Analysis engine: turns a provider-neutral listening dataset into scores.
// Pure functions only; network and storage live elsewhere.

import { albumKey, clamp } from "./acclaim/score.js";
import { classifyGenre, isSpecificSub } from "./genres.js";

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

const NEW_RELEASE_WINDOW_DAYS = 180;
const ACCLAIM_MIN_COVERAGE = 0.3;
const ACCLAIM_MIN_ALBUMS = 3;
const GEM_MIN_CRITIC = 78;
const GEM_MAX_POPULARITY = 45;
const GEM_MIN_CONFIDENCE = 0.4;
const RELIABLE_ALBUM_CONFIDENCE = 0.3;
// Acclaim metrics reach their full share of the score at this confidence;
// below it their weight shrinks so thin evidence moves the score less.
const ACCLAIM_FULL_CONFIDENCE = 0.6;
// Below this share of the full weights there is no score: two or three leftover
// metrics can land anywhere, often near 100.
const MIN_SCORE_WEIGHT = 0.5;
const MIN_POPULATION = 30;
// Even spread across this many groups scores 100.
const CHANNEL_TARGET = 6;
const SUB_TARGET = 12;
const TAG_TARGET = 20;
const SPECIFIC_SUB_TARGET = 8;
const ALBUM_TARGET = 20;
const POPULARITY_MIN_COVERAGE = 0.5;
// A period needs this many tracks, and genres for half of them, to be compared.
const TREND_MIN_TRACKS = 5;
const TREND_MIN_COVERAGE = 0.5;
const TREND_CHANNELS = 5;
// Smaller differences than this (percentage points) are described as steady.
const TREND_MIN_SHIFT = 5;

export function buildAnalysis(dataset, { acclaim = null, population = [] } = {}) {
  const tracks = dataset.tracks || [];
  const artists = dataset.artists || [];
  const artistWeights = new Map();
  tracks.forEach((track, index) => {
    for (const artist of track.artists || []) {
      artistWeights.set(artist.name, (artistWeights.get(artist.name) || 0) + tracks.length - index);
    }
  });
  let tally = tallyGenres(tracks.map((track) => track.artists || []));
  if (!tally.genreWeights.size) tally = tallyGenres(artists.map((artist) => [artist]), { ranked: false });
  const { genreWeights, bucketWeights, subWeights, subTags } = tally;

  const genres = rankMap(genreWeights);
  const buckets = rankMap(bucketWeights);
  const topArtists = rankMap(artistWeights).slice(0, 8);
  const mainstream = mainstreamScore(tracks);
  const diversity = diversityScore(bucketWeights, subWeights, genreWeights);
  const detailDepth = depthScore(tracks, subWeights);
  const discovery = discoveryScore(tracks, mainstream);
  const concentration = concentrationScore(artistWeights);
  const newReleaseSense = newReleaseScore(withOriginalDates(tracks, acclaim), dataset.generatedAt);
  const acclaimResult = acclaimMetrics(tracks, acclaim);
  const parts = {
    diversity,
    detailDepth,
    discovery,
    concentration,
    newReleaseSense,
    criticTaste: acclaimResult.criticTaste,
    hiddenGems: acclaimResult.hiddenGems
  };
  const acclaimScale = Math.min(1, acclaimResult.confidence / ACCLAIM_FULL_CONFIDENCE);
  const weights = { ...SCORE_WEIGHTS, criticTaste: SCORE_WEIGHTS.criticTaste * acclaimScale, hiddenGems: SCORE_WEIGHTS.hiddenGems * acclaimScale };
  const measured = Object.keys(SCORE_WEIGHTS).filter((key) => Number.isFinite(parts[key])).reduce((sum, key) => sum + SCORE_WEIGHTS[key], 0);
  const score = measured >= MIN_SCORE_WEIGHT ? weightedScore(parts, weights) : null;

  return {
    source: dataset.source,
    generatedAt: dataset.generatedAt,
    score,
    metrics: {
      diversity,
      detailDepth,
      discovery,
      concentration,
      newReleaseSense,
      criticTaste: acclaimResult.criticTaste,
      hiddenGems: acclaimResult.hiddenGems,
      mainstream,
      label: scoreLabel(score)
    },
    weights: activeWeights(parts, weights),
    percentile: score === null ? null : percentileOf(score, population),
    acclaim: acclaimResult.report,
    listenedAlbums: listenedAlbums(tracks, acclaim),
    buckets: withSubGenres(withPercent(buckets).slice(0, 8), subWeights, subTags),
    genres: withPercent(genres).slice(0, 12),
    topArtists,
    topTracks: tracks.slice(0, 8).map((track) => ({
      name: track.name,
      artist: track.artists?.map((artist) => artist.name).join(", ") || "",
      album: track.album || "",
      image: track.image,
      popularity: track.popularity
    })),
    summary: buildSummary(score, buckets, genres, concentration, acclaimResult)
  };
}

// Adds up genres over artist lists ordered from most to least played.
function tallyGenres(artistLists, { ranked = true } = {}) {
  const genreWeights = new Map();
  const bucketWeights = new Map();
  // Sub-genre key is "channel\u0000sub"; tags per sub are kept for the tooltip.
  const subWeights = new Map();
  const subTags = new Map();
  let covered = 0;
  const addGenre = (genre, weight) => {
    const { channel, sub } = classifyGenre(genre);
    const subKey = `${channel}\u0000${sub}`;
    genreWeights.set(genre, (genreWeights.get(genre) || 0) + weight);
    bucketWeights.set(channel, (bucketWeights.get(channel) || 0) + weight);
    subWeights.set(subKey, (subWeights.get(subKey) || 0) + weight);
    if (!subTags.has(subKey)) subTags.set(subKey, new Map());
    subTags.get(subKey).set(genre, (subTags.get(subKey).get(genre) || 0) + weight);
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

// Channel shares per listening period, oldest first. Periods without enough
// tracks or genres get null values instead of a guess. Not part of the score.
export function buildTrend(periods) {
  const measured = periods.map(({ key, tracks }) => {
    const list = tracks || [];
    const { bucketWeights, covered } = tallyGenres(list.map((track) => track.artists || []));
    const enough = list.length >= TREND_MIN_TRACKS && covered >= list.length * TREND_MIN_COVERAGE;
    const total = [...bucketWeights.values()].reduce((sum, value) => sum + value, 0);
    return { key, tracks: list.length, covered, shares: enough ? new Map([...bucketWeights].map(([name, value]) => [name, (value / total) * 100])) : null };
  });
  const usable = measured.filter((period) => period.shares);
  const base = { periods: measured.map(({ key, tracks, covered, shares }) => ({ key, tracks, covered, enough: Boolean(shares) })) };
  if (usable.length < 2) return { ...base, status: "insufficient", channels: [], rising: null, falling: null };

  const names = [...new Set(usable.flatMap((period) => [...period.shares.keys()]))];
  const first = usable[0].shares;
  const last = usable.at(-1).shares;
  const peak = (name) => Math.max(...usable.map((period) => period.shares.get(name) || 0));
  const channels = names
    .sort((a, b) => peak(b) - peak(a))
    .slice(0, TREND_CHANNELS)
    .map((name) => ({
      name,
      values: measured.map(({ shares }) => (shares ? Math.round(shares.get(name) || 0) : null)),
      change: Math.round(last.get(name) || 0) - Math.round(first.get(name) || 0)
    }))
    // Same order as the line ends in the chart.
    .sort((a, b) => Math.round(last.get(b.name) || 0) - Math.round(last.get(a.name) || 0));
  const byChange = [...channels].sort((a, b) => b.change - a.change);
  const pick = (channel) => (Math.abs(channel.change) >= TREND_MIN_SHIFT ? { name: channel.name, change: channel.change } : null);
  return {
    ...base,
    status: "ready",
    channels,
    rising: byChange[0].change > 0 ? pick(byChange[0]) : null,
    falling: byChange.at(-1).change < 0 ? pick(byChange.at(-1)) : null
  };
}

// Broad channels carry the most weight; sub-genres add spread inside a channel
// (indie rock and art rock count as more varied than indie rock alone).
function diversityScore(bucketWeights, subWeights, genreWeights) {
  // No genre data at all: leave the metric out instead of scoring it 0.
  if (!bucketWeights.size) return null;
  const channels = spreadScore([...bucketWeights.values()], CHANNEL_TARGET);
  const subs = spreadScore([...subWeights.values()], SUB_TARGET);
  const tags = spreadScore([...genreWeights.values()], TAG_TARGET);
  return Math.round(channels * 0.45 + subs * 0.25 + tags * 0.3);
}

function withSubGenres(buckets, subWeights, subTags) {
  const total = [...subWeights.values()].reduce((sum, value) => sum + value, 0) || 1;
  return buckets.map((bucket) => {
    const subs = [...subWeights.entries()]
      .filter(([key]) => key.startsWith(`${bucket.name}\u0000`))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, value]) => ({
        name: key.split("\u0000")[1],
        percent: Math.round((value / total) * 100),
        tags: rankMap(subTags.get(key)).slice(0, 4).map((tag) => tag.name)
      }));
    return { ...bucket, subs };
  });
}

// Specific sub-genres (not catch-alls like "Pop") and how many different albums
// the tracks come from. Null without genre data.
function depthScore(tracks, subWeights) {
  const specific = [...subWeights.keys()].filter((key) => isSpecificSub(key.split("\u0000")[1])).length;
  const albums = new Set(tracks.map((track) => track.album).filter(Boolean)).size;
  const albumPart = Math.min(100, (albums / clamp(tracks.length, 10, ALBUM_TARGET)) * 100);
  if (!subWeights.size) return null;
  return Math.round(Math.min(100, (specific / SPECIFIC_SUB_TARGET) * 100) * 0.6 + albumPart * 0.4);
}

function discoveryScore(tracks, mainstream) {
  // "Lesser known" cannot be judged without popularity data.
  if (mainstream === null) return null;
  const uniqueArtists = new Set(tracks.flatMap((track) => (track.artists || []).map((artist) => artist.name))).size;
  const artistPart = Math.min(100, (uniqueArtists / clamp(tracks.length / 2, 8, 25)) * 100);
  return Math.round(clamp(artistPart * 0.55 + (100 - mainstream) * 0.45));
}

// Average popularity of the tracks, or of their main artist where the service
// gives no track popularity. Null when too few tracks have either.
function mainstreamScore(tracks) {
  const known = tracks
    .map((track) => (Number.isFinite(track.popularity) ? track.popularity : track.artists?.[0]?.popularity))
    .filter(Number.isFinite);
  if (!known.length || known.length < tracks.length * POPULARITY_MIN_COVERAGE) return null;
  return Math.round(average(known));
}

function concentrationScore(artistWeights) {
  const values = [...artistWeights.values()];
  if (values.length < 2) return values.length === 1 ? 25 : 50;
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  const topShare = Math.max(...values) / total;
  return Math.round(Math.max(0, Math.min(100, 100 - topShare * 100)));
}

// 0 when everything is in one group, 100 when listening is spread as evenly
// as `target` equal groups. A fixed target matters: dividing by the number of
// groups present would give two even genres 100 and eight uneven ones less.
function spreadScore(values, target) {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!total) return 0;
  const entropy = values.reduce((sum, value) => (value > 0 ? sum - (value / total) * Math.log2(value / total) : sum), 0);
  return clamp((entropy / Math.log2(target)) * 100);
}

function scoreLabel(score) {
  if (score === null) return "자료 부족";
  if (score >= 80) return "탐색형 리스너";
  if (score >= 60) return "균형형 리스너";
  if (score >= 40) return "취향 집중형 리스너";
  return "취향 발견 중";
}

export function mapGenreBucket(genre) {
  return classifyGenre(genre)?.channel || "Other";
}

function buildSummary(score, buckets, genres, concentration, acclaimResult) {
  const genreText = buckets.length
    ? `${buckets[0].name} 채널이 가장 크고, 세부적으로는 ${genres[0].name} 취향이 두드러져요.`
    : "아직 장르 정보가 없어서 장르 지표는 점수에서 뺐어요.";
  const stance = concentration >= 70 ? "여러 아티스트를 폭넓게 찾아 듣는 편이에요." : "좋아하는 아티스트를 깊게 파고드는 편이에요.";
  const critic = acclaimResult.report.status === "ready"
    ? ` 자주 듣는 앨범의 평단·청취자 평가는 평균 ${Math.round(acclaimResult.averageCritic)}점이에요.`
    : "";
  const scoreText = score === null
    ? "점수를 매길 만큼 자료가 모이지 않아서 총점은 아직 비워 뒀어요."
    : `점수 ${score}점은 음악 실력의 순위가 아니라 장르 다양성, 감상 깊이, 새 음악을 찾는 성향, 평단이 주목한 음악을 듣는 정도를 합친 값이에요.`;
  return `${genreText} ${stance}${critic} ${scoreText}`;
}

function rankMap(map) {
  return [...map.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

function withPercent(items) {
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
  return items.map((item) => ({ ...item, percent: Math.round((item.value / total) * 100) }));
}

function average(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function weightedScore(parts, table = SCORE_WEIGHTS) {
  let total = 0;
  let weights = 0;
  for (const [key, weight] of Object.entries(table)) {
    if (!Number.isFinite(parts[key])) continue;
    total += parts[key] * weight;
    weights += weight;
  }
  return weights ? Math.round(total / weights) : 0;
}

function activeWeights(parts, table = SCORE_WEIGHTS) {
  const active = Object.entries(table).filter(([key, weight]) => Number.isFinite(parts[key]) && weight > 0);
  const sum = active.reduce((total, [, weight]) => total + weight, 0) || 1;
  return Object.fromEntries(active.map(([key, weight]) => [key, Math.round((weight / sum) * 100)]));
}

// Streaming services date a remaster or reissue by its new release. Use the
// album's first release when MusicBrainz knows an earlier one.
function withOriginalDates(tracks, acclaim) {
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
    const ageDays = (now - released) / (24 * 60 * 60 * 1000);
    if (ageDays >= -7 && ageDays <= NEW_RELEASE_WINDOW_DAYS) fresh += weight;
  });
  if (!dated) return null;
  return Math.round(clamp(((fresh / dated) / 0.4) * 100));
}

function parseReleaseDate(value) {
  const text = String(value || "");
  if (!/^\d{4}/.test(text)) return null;
  // Year-only or year-month dates are treated as the middle of that period.
  const normalized = text.length === 4 ? `${text}-07-01` : text.length === 7 ? `${text}-15` : text;
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? time : null;
}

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
    const gem = summary.qualityScore >= GEM_MIN_CRITIC && confidence >= GEM_MIN_CONFIDENCE && Number.isFinite(popularity) && popularity < GEM_MAX_POPULARITY;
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

  if (coverage < ACCLAIM_MIN_COVERAGE || reliableAlbums < ACCLAIM_MIN_ALBUMS) {
    const status = acclaim.pending ? "collecting" : acclaim.failed > (acclaim.total - albums.size) / 2 ? "unreachable" : "insufficient";
    return { ...empty(status), report: { status, ...base } };
  }

  const averageCritic = qualitySum / trustWeight;
  return {
    criticTaste: Math.round(clamp(((averageCritic - 55) / (88 - 55)) * 100)),
    hiddenGems: Math.round(clamp(((gemWeight / trustWeight) / 0.35) * 100)),
    averageCritic,
    confidence,
    report: { status: acclaim.pending ? "updating" : "ready", ...base }
  };
}

const MAX_LISTED_ALBUMS = 20;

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

// Where this score sits among everyone who consented to store results.
export function percentileOf(score, population) {
  if (!Array.isArray(population) || population.length < MIN_POPULATION) return null;
  const below = population.filter((value) => value < score).length;
  const equal = population.filter((value) => value === score).length;
  return Math.round(((below + equal / 2) / population.length) * 100);
}

