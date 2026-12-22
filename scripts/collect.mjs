// Collects open data for a list of albums and their artists into the local
// SQLite cache, then prints coverage and distributions. Fills the cache ahead
// of time and shows whether scales (popularity, outlet leniency) fit real data.
//
//   npm run collect                      (scripts/reference-albums.json)
//   npm run collect -- my-albums.json    ([["artist", "album", "region"], ...])
//
// Albums already cached are not requested again, so it can be stopped and rerun.
// Behind an HTTP proxy on Node 22, run with NODE_USE_ENV_PROXY=1.

import { readFileSync } from "node:fs";
import { createAcclaimService } from "../server/acclaim/index.js";
import { albumKey, normalizeKey } from "../server/acclaim/score.js";
import { popularityFromArtistListeners } from "../server/acclaim/artists.js";

const file = process.argv[2] || new URL("reference-albums.json", import.meta.url);
const list = JSON.parse(readFileSync(file, "utf8")).map(([artist, album, region = "-"]) => ({ artist, album, region }));
const service = createAcclaimService({
  contact: process.env.ACCLAIM_CONTACT,
  discogsToken: process.env.DISCOGS_TOKEN,
  lastfmKey: process.env.LASTFM_API_KEY
});

const look = () => ({ albums: service.lookup(list), artists: service.lookupArtists(list) });
let state = look();
while (state.albums.pending || state.artists.pending) {
  process.stderr.write(`waiting: ${state.albums.pending} albums, ${state.artists.pending} artists\n`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
  state = look();
}

console.log("region | artist - album | quality | confidence | critics | album listeners pop | artist pop | artist genres");
for (const item of list) {
  const summary = state.albums.summaries.get(albumKey(item.artist, item.album));
  const profile = state.artists.profiles.get(normalizeKey(item.artist));
  console.log([
    item.region, `${item.artist} - ${item.album}`, summary?.qualityScore ?? "-", summary?.confidence ?? "-",
    summary?.criticCount ?? 0, summary?.popularity ?? "-", popularityFromArtistListeners(profile?.listeners) ?? "-",
    profile?.genres.join(", ") || "-"
  ].join(" | "));
}

console.log("\nregion | albums | matched | with quality | mean confidence | artists with genres");
for (const region of [...new Set(list.map((item) => item.region))]) {
  const items = list.filter((item) => item.region === region);
  const found = items.map((item) => state.albums.summaries.get(albumKey(item.artist, item.album))).filter(Boolean);
  const rated = found.filter((summary) => Number.isFinite(summary.qualityScore));
  const names = [...new Set(items.map((item) => normalizeKey(item.artist)))];
  const mean = found.reduce((sum, summary) => sum + summary.confidence, 0) / items.length;
  console.log([region, items.length, found.length, rated.length, mean.toFixed(2), `${names.filter((name) => state.artists.profiles.get(name)?.genres.length).length}/${names.length}`].join(" | "));
}
if (state.albums.failed) console.log(`\n${state.albums.failed} albums failed (network); rerun in an hour.`);
console.log("\noutlet calibration:", JSON.stringify(service.calibration()));
