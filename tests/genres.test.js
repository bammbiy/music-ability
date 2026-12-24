import test from "node:test";
import assert from "node:assert/strict";
import { classifyGenre, GENRE_CHANNELS, localizeGenre } from "../server/scoring/genres.js";
import { buildAnalysis } from "../server/scoring/analysis.js";

test("classifyGenre puts regional and specific tags before broad ones", () => {
  const cases = {
    "korean indie": ["K-pop / Korean", "Korean Indie / Rock"],
    "k-pop girl group": ["K-pop / Korean", "K-pop"],
    "japanese r&b": ["J-pop / Japanese", "Japanese Hip-hop / R&B"],
    "indie rock": ["Indie / Alternative", "Indie Rock"],
    "art rock": ["Rock", "Art / Prog Rock"],
    "bedroom pop": ["Indie / Alternative", "Bedroom Pop / Lo-fi"],
    "drum and bass": ["Electronic", "Drum and Bass / UK Garage"],
    "dance pop": ["Pop", "Dance Pop"],
    "jazz rap": ["Hip-hop / Rap", "Jazz Rap / Boom Bap"],
    "Hip-Hop/Rap": ["Hip-hop / Rap", "Hip-hop"],
    "R&B/Soul": ["R&B / Soul", "R&B"],
    "alternative metal": ["Metal", "Metal"],
    "reggaeton": ["Latin", "Reggaeton / Urbano"],
    "polka": ["Other", "Other"]
  };
  for (const [tag, [channel, sub]] of Object.entries(cases)) {
    assert.deepEqual(classifyGenre(tag), { channel, sub }, tag);
  }
  assert.ok(GENRE_CHANNELS.length >= 14);
});

test("localizeGenre puts open tags for Korean and Japanese artists in their regional channel", () => {
  const sub = (genre, country) => classifyGenre(localizeGenre(genre, country)).sub;
  assert.equal(sub("indie rock", "KR"), "Korean Indie / Rock");
  assert.equal(sub("dance-pop", "KR"), "K-pop");
  assert.equal(sub("dream pop", "KR"), "Korean Indie / Rock");
  assert.equal(sub("contemporary r&b", "KR"), "Korean R&B");
  assert.equal(sub("indie pop", "JP"), "J-rock");
  assert.equal(sub("city pop", "JP"), "City Pop");
  assert.equal(sub("k-pop", "KR"), "K-pop");
  assert.equal(sub("shibuya-kei", "JP"), "J-pop");
  assert.equal(sub("jazz fusion", "JP"), "Jazz Fusion / Nu Jazz");
  assert.equal(sub("indie rock", "US"), "Indie Rock");
});

test("classifyGenre ignores catalog tags that are not genres", () => {
  assert.equal(classifyGenre("Music"), null);
  assert.equal(classifyGenre(""), null);
});

test("analysis groups sub-genres under each channel", () => {
  const analysis = buildAnalysis({
    source: "test",
    tracks: [
      { name: "a", album: "A", popularity: 40, artists: [{ name: "X", genres: ["indie rock", "shoegaze", "Music"] }] },
      { name: "b", album: "B", popularity: 40, artists: [{ name: "Y", genres: ["art rock"] }] }
    ]
  });
  const indie = analysis.buckets.find((bucket) => bucket.name === "Indie / Alternative");
  assert.deepEqual(indie.subs.map((sub) => sub.name).sort(), ["Indie Rock", "Shoegaze / Dream Pop"]);
  assert.deepEqual(indie.subs.find((sub) => sub.name === "Indie Rock").tags, ["indie rock"]);
  assert.ok(!analysis.genres.some((genre) => genre.name === "Music"));
});
