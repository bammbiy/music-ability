import test from "node:test";
import assert from "node:assert/strict";
import { artistsForTrend, artistsToFill, fillFromProfiles } from "../server/acclaim/artists.js";
import { albumKey } from "../server/acclaim/keys.js";
import { summarizeAlbum } from "../server/acclaim/score.js";
import { acclaimMetrics } from "../server/scoring/acclaim-metrics.js";
import { buildAnalysis, percentileOf } from "../server/scoring/analysis.js";
import { newReleaseScore } from "../server/scoring/metrics.js";
import { buildTrend } from "../server/scoring/trend.js";

const genres = ["indie rock"];
const tracks = [
  { name: "t1", album: "Loved", releaseDate: "2024-05-01", popularity: 30, artists: [{ name: "Quiet Band", genres }] },
  { name: "t2", album: "Hit", releaseDate: "2020-01-01", popularity: 90, artists: [{ name: "Star", genres: ["pop"] }] },
  { name: "t3", album: "Middle", releaseDate: "2019", popularity: 60, artists: [{ name: "Other", genres: ["house"] }] },
  { name: "t4", album: "Unknown", releaseDate: "", popularity: 50, artists: [{ name: "Nobody", genres: ["jazz"] }] }
];

function acclaimFor(records, extra = {}) {
  const summaries = new Map(records.map((record) => {
    const key = albumKey(record.artist, record.album);
    return [key, summarizeAlbum({ ...record, key })];
  }));
  return { summaries, pending: 0, total: 4, enabled: true, ...extra };
}

const records = [
  { artist: "Quiet Band", album: "Loved", critics: [{ source: "metacritic", score: 90 }], lastfm: { listeners: 5000 } },
  { artist: "Star", album: "Hit", critics: [{ source: "metacritic", score: 65 }], lastfm: { listeners: 4_000_000 } },
  { artist: "Other", album: "Middle", critics: [{ source: "metacritic", score: 75 }], lastfm: { listeners: 200_000 } }
];

test("new release metric counts music from the last six months", () => {
  assert.equal(newReleaseScore(tracks, "2024-06-01T00:00:00Z"), 100);
  assert.equal(newReleaseScore(tracks, "2026-01-01T00:00:00Z"), 0);
  assert.equal(newReleaseScore([{ releaseDate: "" }], "2024-06-01T00:00:00Z"), null);
});

test("critic metrics need enough covered albums", () => {
  const sparse = acclaimMetrics(tracks, acclaimFor(records.slice(0, 1)));
  assert.equal(sparse.criticTaste, null);
  assert.equal(sparse.report.status, "insufficient");

  const collecting = acclaimMetrics(tracks, acclaimFor(records.slice(0, 1), { pending: 3 }));
  assert.equal(collecting.report.status, "collecting");

  const ready = acclaimMetrics(tracks, acclaimFor(records));
  assert.equal(ready.report.status, "ready");
  assert.ok(ready.criticTaste > 0 && ready.criticTaste <= 100);
  assert.ok(ready.hiddenGems > 0, "the acclaimed, rarely played album counts as a hidden gem");
  assert.equal(ready.report.albums[0].album, "Loved");
  assert.equal(ready.report.albums[0].gem, true);
});

test("disabled acclaim leaves critic metrics out of the score", () => {
  const without = buildAnalysis({ tracks, artists: [], generatedAt: "2024-06-01T00:00:00Z" });
  assert.equal(without.metrics.criticTaste, null);
  assert.equal(without.acclaim.status, "unavailable");
  assert.equal(without.weights.criticTaste, undefined);
  assert.equal(Object.values(without.weights).reduce((a, b) => a + b, 0) >= 99, true);

  const withData = buildAnalysis({ tracks, artists: [], generatedAt: "2024-06-01T00:00:00Z" }, { acclaim: acclaimFor(records) });
  assert.ok(Number.isFinite(withData.metrics.criticTaste));
  assert.ok(withData.weights.criticTaste > 0);
  assert.match(withData.summary, /평단·청취자 평가/);
});

test("percentile needs a large enough population", () => {
  assert.equal(percentileOf(70, [60, 80]), null);
  const population = Array.from({ length: 100 }, (_, index) => index);
  assert.equal(percentileOf(50, population), 51);
  assert.equal(percentileOf(0, population), 1);
});

test("network failures are reported separately from missing data", () => {
  const result = acclaimMetrics(tracks, { summaries: new Map(), pending: 0, failed: 4, total: 4, enabled: true });
  assert.equal(result.report.status, "unreachable");
  assert.equal(result.criticTaste, null);
});

test("community ratings stand in when no critic score exists", () => {
  const audienceOnly = records.map(({ critics, ...record }) => ({ ...record, musicbrainz: { rating: 90, votes: 200 } }));
  const result = acclaimMetrics(tracks, acclaimFor(audienceOnly));
  assert.equal(result.report.status, "ready");
  assert.ok(result.criticTaste > 0);
  assert.equal(result.report.albums[0].qualityBasis, "audience");
});

test("thin evidence shrinks the acclaim share of the score", () => {
  const weak = records.map(({ critics, ...record }) => ({ ...record, musicbrainz: { rating: 90, votes: 3 } }));
  const strong = records.map((record) => ({ ...record, critics: [...record.critics, { source: "pitchfork", score: record.critics[0].score }, { source: "allmusic", score: record.critics[0].score }], musicbrainz: { rating: 85, votes: 400 } }));
  const dataset = { tracks, artists: [], generatedAt: "2024-06-01T00:00:00Z" };
  const weakResult = buildAnalysis(dataset, { acclaim: acclaimFor(weak) });
  const strongResult = buildAnalysis(dataset, { acclaim: acclaimFor(strong) });
  assert.ok(strongResult.acclaim.confidence > weakResult.acclaim.confidence);
  assert.ok((strongResult.weights.criticTaste || 0) > (weakResult.weights.criticTaste || 0));
  assert.equal(strongResult.acclaim.credibility === "high" || strongResult.acclaim.credibility === "medium", true);
  assert.ok(strongResult.acclaim.evidence.criticReviews >= 9);
});

test("albums with settled but thin evidence are flagged for ratings", () => {
  const strong = [{ artist: "Quiet Band", album: "Loved", critics: [{ source: "metacritic", score: 90 }, { source: "pitchfork", score: 9 }, { source: "allmusic", score: 4.5 }], musicbrainz: { rating: 85, votes: 400 } }];
  const keys = tracks.map((track) => albumKey(track.artists[0].name, track.album));
  // "Hit" is still being collected, so it is not flagged yet.
  const settled = new Set(keys.filter((key) => key !== albumKey("Star", "Hit")));
  const albums = buildAnalysis({ tracks, artists: [], generatedAt: "2024-06-01T00:00:00Z" }, { acclaim: acclaimFor(strong, { settled }) }).listenedAlbums;
  const flag = (album) => albums.find((entry) => entry.album === album).needsRatings;
  assert.equal(flag("Loved"), false);
  assert.equal(flag("Hit"), false);
  assert.equal(flag("Middle"), true);
  assert.equal(flag("Unknown"), true);
});

const listen = (genreLists, extra = {}) => ({
  generatedAt: "2024-06-01T00:00:00Z",
  tracks: genreLists.map((list, index) => ({ name: `t${index}`, album: `a${index}`, popularity: 50, artists: [{ name: `n${index}`, genres: list }], ...extra }))
});
const diversityOf = (genreLists) => buildAnalysis(listen(genreLists)).metrics.diversity;

test("more genres always means more diversity than a few even ones", () => {
  const two = diversityOf([["jazz"], ["techno"], ["techno"], ["jazz"]]);
  const many = diversityOf([["jazz"], ["techno"], ["k-pop"], ["metal"], ["reggae"], ["folk"], ["k-pop"], ["k-pop"]]);
  assert.equal(diversityOf([["jazz"], ["jazz"]]), 0);
  assert.ok(two < 50, `two genres: ${two}`);
  assert.ok(many > two + 20, `many genres: ${many}`);
});

test("an artist with many tags does not outweigh one with a single tag", () => {
  const result = buildAnalysis(listen([["jazz"], ["house", "techno", "trance", "edm"], ["jazz"]]));
  // Weights 3 + 1 for jazz, 2 for electronic.
  assert.deepEqual(result.buckets.map((bucket) => [bucket.name, bucket.percent]), [["Jazz / Blues", 67], ["Electronic", 33]]);
});

test("missing genre and popularity data leaves metrics out", () => {
  const result = buildAnalysis(listen([[], []], { popularity: null }));
  assert.equal(result.score, null);
  assert.equal(result.metrics.diversity, null);
  assert.equal(result.metrics.discovery, null);
  assert.equal(result.metrics.mainstream, null);
  assert.match(result.summary, /아직 장르 정보가 없어서/);
});

test("a reissue of an old album is not a new release", () => {
  const reissue = [{ name: "t", album: "Old", releaseDate: "2024-05-20", popularity: 50, artists: [{ name: "Band", genres: ["rock"] }] }];
  const dataset = { tracks: reissue, generatedAt: "2024-06-01T00:00:00Z" };
  assert.equal(buildAnalysis(dataset).metrics.newReleaseSense, 100);
  const acclaim = acclaimFor([{ artist: "Band", album: "Old", releaseDate: "1975-01-01", critics: [] }]);
  assert.equal(buildAnalysis(dataset, { acclaim }).metrics.newReleaseSense, 0);
});

test("open profiles fill only what the service left out", () => {
  const dataset = { artists: [], tracks: [{ album: "A", artists: [{ name: "Known", genres: ["jazz"], popularity: 20 }, { name: "Blank", genres: [], popularity: null }] }] };
  assert.deepEqual(artistsToFill(dataset), [{ artist: "Blank", album: "A" }]);
  const profile = { genres: ["indie rock"], country: "KR", listeners: 5000 };
  const { dataset: filled, genresFilled } = fillFromProfiles(dataset, new Map([["known", profile], ["blank", profile]]));
  const [known, blank] = filled.tracks[0].artists;
  assert.deepEqual([known.genres, known.popularity], [["jazz"], 20]);
  assert.deepEqual(blank.genres, ["korean indie rock"]);
  assert.ok(blank.popularity > 0 && blank.popularity < 100);
  assert.equal(genresFilled, 1);

  // No artist genres: the album's, then the country.
  const solo = { tracks: [{ album: "A", artists: [{ name: "Blank", genres: [], popularity: null }] }] };
  const bare = new Map([["blank", { genres: [], country: "KR", listeners: 5000 }]]);
  const genresOf = (summaries) => fillFromProfiles(solo, bare, summaries).dataset.tracks[0].artists[0].genres;
  assert.deepEqual(genresOf(new Map([["blank::a", { genres: ["jazz"] }]])), ["jazz"]);
  assert.deepEqual(genresOf(new Map()), ["korean"]);
  assert.deepEqual(dataset.tracks[0].artists[1].genres, [], "the original dataset is untouched");
});

const played = (...names) => names.map((genre) => ({ artists: [{ name: genre || "unknown", genres: genre ? [genre] : [] }] }));

test("taste trend compares channel shares between periods", () => {
  const trend = buildTrend([
    { key: "long", tracks: played("house", "house", "house", "jazz", "jazz") },
    { key: "medium", tracks: played("house", "jazz", "house", "jazz", "house") },
    { key: "short", tracks: played("jazz", "jazz", "jazz", "jazz", "house") }
  ]);
  assert.equal(trend.status, "ready");
  assert.deepEqual(trend.channels.map((channel) => [channel.name, channel.values]), [["Jazz / Blues", [20, 40, 93]], ["Electronic", [80, 60, 7]]]);
  assert.deepEqual(trend.rising, { name: "Jazz / Blues", change: 73 });
  assert.deepEqual(trend.falling, { name: "Electronic", change: -73 });
});

test("taste trend leaves out periods with thin data", () => {
  const good = played("house", "house", "jazz", "jazz", "house");
  const trend = buildTrend([{ key: "long", tracks: null }, { key: "medium", tracks: good }, { key: "short", tracks: good }]);
  assert.deepEqual(trend.channels[0].values.map((value) => value === null), [true, false, false]);
  assert.deepEqual([trend.rising, trend.falling], [null, null], "no change is not described as a change");
  const unknown = played("house", "", "", "", "jazz");
  assert.equal(buildTrend([{ key: "long", tracks: unknown }, { key: "short", tracks: good }]).status, "insufficient");
});

test("trend lookups skip known artists and take turns between periods", () => {
  const by = (name, genres = []) => ({ album: "", artists: [{ name, genres }] });
  const wanted = artistsForTrend({ periods: { long: [by("A"), by("B")], short: [by("C"), by("D", ["jazz"]), by("E")] } }, [{ artist: "B" }]);
  assert.deepEqual(wanted.map((item) => item.artist), ["A", "C", "E"]);
});
