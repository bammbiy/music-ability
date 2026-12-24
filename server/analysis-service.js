// Turns a listening dataset into the analysis the dashboard shows: fills gaps
// from open data, scores it, and saves the result for users who consented.

import { fileURLToPath } from "node:url";
import { createAcclaimService } from "./acclaim/index.js";
import { artistsForTrend, artistsToFill, fillFromProfiles } from "./acclaim/artists.js";
import { ACCLAIM } from "./config.js";
import { demoDataset } from "./demo.js";
import { buildAnalysis } from "./scoring/analysis.js";
import { buildTrend } from "./scoring/trend.js";
import { getLatestScores, getUserRatings, saveAnalysisSnapshot } from "./store.js";

const DATASET_REUSE_MS = 15 * 60 * 1000;
const POPULATION_TTL_MS = 10 * 60 * 1000;
const NO_PROFILES = { profiles: new Map(), pending: 0 };

export const acclaim = createAcclaimService({
  ...ACCLAIM,
  sampleFile: fileURLToPath(new URL("./acclaim/sample-albums.json", import.meta.url))
});
let population = { scores: [], expiresAt: 0 };

export function analyzeDemo() {
  return analyze(demoDataset, { sample: true });
}

// Keeps the dataset so follow-up polls do not call the provider API again.
export function analyzeNewDataset(session, dataset) {
  Object.assign(session, { lastDataset: dataset, lastDatasetAt: Date.now(), lastSnapshotId: null });
  return analyzeLastDataset(session);
}

export function hasFreshDataset(session) {
  return Boolean(session.lastDataset) && session.lastDatasetAt > Date.now() - DATASET_REUSE_MS;
}

export function analyzeLastDataset(session) {
  const { lastDataset: dataset, userId = "" } = session;
  const canSave = Boolean(session.analysisConsent && userId);
  const analysis = analyze(dataset, { userId });
  const ratings = getUserRatings(canSave ? userId : "", analysis.listenedAlbums.map((album) => album.key));
  analysis.listenedAlbums = analysis.listenedAlbums.map((album) => ({ ...album, myRating: ratings.get(album.key) ?? null }));
  analysis.ratingsEnabled = canSave;

  // One snapshot per dataset, once album scores have settled.
  const settled = !["collecting", "updating"].includes(analysis.acclaim.status) && !analysis.enrichment.pending;
  if (canSave && settled && analysis.score !== null && !session.lastSnapshotId) {
    session.lastSnapshotId = saveAnalysisSnapshot({ userId, provider: dataset.provider, analysis });
  }
  return analysis;
}

function analyze(dataset, { sample = false, userId = "" } = {}) {
  const albums = dataset.tracks.map((track) => ({ artist: track.artists[0]?.name, album: track.album }));
  const wanted = artistsToFill(dataset);
  const artists = sample ? NO_PROFILES : acclaim.lookupArtists(wanted);
  const albumData = acclaim.lookup(albums, { sample, excludeUserId: userId });
  const filled = fillFromProfiles(dataset, artists.profiles, albumData.summaries);
  return {
    ...buildAnalysis(filled.dataset, { acclaim: albumData, population: sample ? [] : populationScores() }),
    enrichment: { pending: artists.pending, genres: filled.genresFilled },
    trend: trendFor(dataset, { sample, wanted, artists, summaries: albumData.summaries })
  };
}

// Artists of the other periods are queued after the ones the score needs, and
// the score never waits for them.
function trendFor(dataset, { sample, wanted, artists, summaries }) {
  // Apple Music only gives recently played songs, without periods.
  if (!dataset.periods) return { status: "unsupported", periods: [], channels: [], pending: 0 };
  const extra = sample ? NO_PROFILES : acclaim.lookupArtists(artistsForTrend(dataset, wanted));
  const profiles = new Map([...artists.profiles, ...extra.profiles]);
  const periods = Object.entries({ long: dataset.periods.long, medium: dataset.tracks, short: dataset.periods.short });
  // Filled together so an artist gets the same genres in every period.
  const { tracks } = fillFromProfiles({ tracks: periods.flatMap(([, list]) => list || []) }, profiles, summaries).dataset;
  const filled = periods.map(([key, list]) => ({ key, tracks: tracks.splice(0, list?.length || 0) }));
  return { ...buildTrend(filled), pending: artists.pending + extra.pending };
}

function populationScores() {
  if (population.expiresAt < Date.now()) {
    population = { scores: getLatestScores(), expiresAt: Date.now() + POPULATION_TTL_MS };
  }
  return population.scores;
}
