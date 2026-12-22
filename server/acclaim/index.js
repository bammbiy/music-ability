// Album acclaim service: looks up cached scores, queues missing albums for
// background collection, and keeps a learned per-source calibration.

import { readFileSync } from "node:fs";
import { createSources } from "./sources.js";
import { albumKey, learnSourceCalibration, normalizeKey, summarizeAlbum } from "./score.js";
import { getAlbumScores, getArtistProfiles, getCommunityRatings, listAlbumRecords, saveAlbumScore, saveArtistProfile } from "../store.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const TTL_MS = { ok: 30 * DAY_MS, partial: DAY_MS, not_found: 7 * DAY_MS, error: 60 * 60 * 1000 };
// Without genres most of the score is missing, so a failed artist is retried sooner.
const ARTIST_ERROR_TTL_MS = 10 * 60 * 1000;
const MAX_QUEUE = 2000;
// Requests are spaced per host in sources.js, so extra workers only fill the
// time one album spends waiting on a different host.
const WORKERS = 3;
const CALIBRATION_TTL_MS = 30 * 60 * 1000;

export function createAcclaimService({ enabled = true, contact, discogsToken, lastfmKey, sampleFile } = {}) {
  const sources = createSources({ contact, discogsToken, lastfmKey });
  const sampleRecords = loadSamples(sampleFile);
  const queue = [];
  const artistQueue = [];
  const queued = new Set();
  let workers = 0;
  let calibration = { value: {}, expiresAt: 0 };

  // excludeUserId: the viewer, whose own album ratings must not count toward
  // their own result.
  function lookup(albums, { sample = false, excludeUserId = "" } = {}) {
    const wanted = new Map();
    for (const item of albums) {
      const key = albumKey(item.artist, item.album);
      if (key && !wanted.has(key)) wanted.set(key, { key, artist: item.artist, album: item.album });
    }

    const summaries = new Map();
    // Keys whose open-data lookup is finished (found or not), so a missing or
    // thin summary means the evidence really is thin, not still on its way.
    const settled = new Set();
    let pending = 0;
    let notFound = 0;
    let failed = 0;

    if (sample) {
      for (const key of wanted.keys()) {
        const record = sampleRecords.get(key);
        if (record) summaries.set(key, summarizeAlbum(record, currentCalibration()));
        else notFound += 1;
        settled.add(key);
      }
      return { summaries, settled, pending, notFound, failed, total: wanted.size, enabled: true };
    }

    const cached = getAlbumScores([...wanted.keys()]);
    const community = getCommunityRatings([...wanted.keys()], excludeUserId);
    for (const [key, item] of wanted) {
      const hit = cached.get(key);
      const members = community.get(key) || null;
      if ((hit && hit.status !== "error") || !enabled) settled.add(key);
      if (hit?.status === "ok") {
        summaries.set(key, summarizeAlbum(hit.record, currentCalibration(), members));
        continue;
      }
      // No open data (yet, or at all), but Music Ability users rated it.
      if (members) {
        summaries.set(key, summarizeAlbum({ ...item, critics: [], sources: ["members"] }, currentCalibration(), members));
      }
      if (hit?.status === "error") {
        failed += 1;
      } else if (hit) {
        notFound += 1;
      } else if (enabled) {
        enqueue(item);
        pending += 1;
      }
    }

    return { summaries, settled, pending, notFound, failed, total: wanted.size, enabled };
  }

  // Cached public profiles (genres, listeners) by normalized artist name.
  // Unknown artists are queued; pending counts the ones still on their way.
  function lookupArtists(items) {
    const wanted = new Map();
    for (const { artist, album } of items) {
      const key = normalizeKey(artist);
      if (key && !wanted.has(key)) wanted.set(key, { artist, album });
    }
    const profiles = new Map();
    let pending = 0;
    const cached = enabled ? getArtistProfiles([...wanted.keys()]) : new Map();
    for (const [key, item] of wanted) {
      const hit = cached.get(key);
      if (hit?.status === "ok") {
        profiles.set(key, hit.record);
      } else if (!hit && enabled) {
        if (enqueue({ kind: "artist", key, ...item })) pending += 1;
      }
    }
    return { profiles, pending };
  }

  // Returns false only when the queue is full and the item was not taken.
  function enqueue(item) {
    const id = `${item.kind || "album"}:${item.key}`;
    if (queued.has(id)) return true;
    if (queue.length + artistQueue.length >= MAX_QUEUE) return false;
    queued.add(id);
    // Artists first: genres shape more of the score than any one album.
    if (item.kind === "artist") artistQueue.push({ ...item, id });
    else queue.push({ ...item, id });
    if (workers < WORKERS) run();
    return true;
  }

  async function run() {
    workers += 1;
    while (artistQueue.length || queue.length) {
      const item = artistQueue.shift() || queue.shift();
      try {
        const isArtist = item.kind === "artist";
        const { status, partial, record, error } = isArtist ? await sources.collectArtist(item) : await sources.collect(item);
        const entry = { ...item, status, record, ttlMs: partial ? TTL_MS.partial : TTL_MS[status] };
        if (isArtist) saveArtistProfile({ ...entry, ttlMs: status === "error" ? ARTIST_ERROR_TTL_MS : entry.ttlMs });
        else saveAlbumScore(entry);
        if (error) console.warn(`acclaim: ${item.artist}${isArtist ? "" : ` - ${item.album}`}: ${error}`);
      } catch (error) {
        console.error("acclaim: collection failed", error);
      } finally {
        queued.delete(item.id);
      }
    }
    workers -= 1;
  }

  function currentCalibration() {
    if (calibration.expiresAt > Date.now()) return calibration.value;
    try {
      calibration = { value: learnSourceCalibration(listAlbumRecords()), expiresAt: Date.now() + CALIBRATION_TTL_MS };
    } catch (error) {
      console.error("acclaim: calibration failed", error);
      calibration = { value: {}, expiresAt: Date.now() + 60 * 1000 };
    }
    return calibration.value;
  }

  return {
    lookup,
    lookupArtists,
    status: () => ({ enabled, queued: queue.length + artistQueue.length, running: workers > 0, sources: { musicbrainz: enabled, wikidata: enabled, ...sources.enabled } }),
    calibration: currentCalibration
  };
}

function loadSamples(file) {
  const records = new Map();
  if (!file) return records;
  try {
    for (const record of JSON.parse(readFileSync(file, "utf8"))) {
      const key = albumKey(record.artist, record.album);
      records.set(key, { ...record, key, sample: true });
    }
  } catch (error) {
    console.error("acclaim: could not load sample records", error);
  }
  return records;
}
