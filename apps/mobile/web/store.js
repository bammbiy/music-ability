// server/store.js for the phone apps: the same functions on localStorage
// instead of SQLite. tests/mobile.test.js runs the same checks on both.
//
// ma.user   what the person agreed to save (consent, ratings, scores) + settings
// ma.cache  public album and artist data; dropped first when space runs out

const MAX_ALBUMS = 600;
const MAX_ARTISTS = 600;
const MAX_SNAPSHOTS = 200;
const CACHE_WRITE_DELAY_MS = 1500;

const user = { settings: {}, users: {}, snapshots: [], feedback: [], ratings: [], nextId: 1, ...read("ma.user") };
const cache = { albums: {}, artists: {}, ...read("ma.cache") };
let cacheTimer = null;

function read(name) {
  try {
    return JSON.parse(localStorage.getItem(name)) || {};
  } catch {
    return {};
  }
}

function writeUser() {
  const text = JSON.stringify(user);
  try {
    localStorage.setItem("ma.user", text);
  } catch {
    localStorage.removeItem("ma.cache");
    localStorage.setItem("ma.user", text);
  }
}

// Collection saves albums one by one; write them together.
function writeCacheSoon() {
  cacheTimer ||= setTimeout(() => {
    cacheTimer = null;
    trim(cache.albums, MAX_ALBUMS);
    trim(cache.artists, MAX_ARTISTS);
    try {
      localStorage.setItem("ma.cache", JSON.stringify(cache));
    } catch {
      trim(cache.albums, MAX_ALBUMS / 4);
      trim(cache.artists, MAX_ARTISTS / 4);
      try {
        localStorage.setItem("ma.cache", JSON.stringify(cache));
      } catch {
        localStorage.removeItem("ma.cache");
      }
    }
  }, CACHE_WRITE_DELAY_MS);
}

function trim(entries, max) {
  const keys = Object.keys(entries);
  if (keys.length <= max) return;
  keys.sort((a, b) => entries[a].fetchedAt - entries[b].fetchedAt);
  for (const key of keys.slice(0, keys.length - max)) delete entries[key];
}

function fresh(entries, keys) {
  const now = Date.now();
  const found = new Map();
  for (const key of keys) {
    const entry = Object.hasOwn(entries, key) ? entries[key] : null;
    if (entry && entry.expiresAt > now) found.set(key, { status: entry.status, record: structuredClone(entry.record) });
  }
  return found;
}

function put(entries, { key, status, record, ttlMs }) {
  const now = Date.now();
  entries[key] = { status, record: structuredClone(record), fetchedAt: now, expiresAt: now + ttlMs };
  writeCacheSoon();
}

export function getSetting(name) {
  return user.settings[name] ?? null;
}

export function saveSetting(name, value) {
  user.settings[name] = value;
  writeUser();
}

export function saveConsent({ userId, provider, consentedAt }) {
  user.users[userId] = { provider, consentedAt };
  writeUser();
}

export function hasConsent(userId) {
  return Boolean(userId && Object.hasOwn(user.users, userId));
}

function requireUser(userId) {
  if (!hasConsent(userId)) throw new Error("unknown user");
}

export function saveAnalysisSnapshot({ userId, provider, analysis }) {
  requireUser(userId);
  const id = user.nextId++;
  const { score, metrics, buckets, genres } = analysis;
  user.snapshots.push({ id, userId, provider, score, metrics, buckets, genres, createdAt: new Date().toISOString() });
  user.snapshots.splice(0, user.snapshots.length - MAX_SNAPSHOTS);
  writeUser();
  return id;
}

export function saveFeedback({ userId, targetType, targetId, rating, snapshotId = null }) {
  requireUser(userId);
  user.feedback.push({ id: user.nextId++, userId, targetType, targetId, rating, snapshotId, createdAt: new Date().toISOString() });
  writeUser();
}

export function deleteUserData(userId) {
  delete user.users[userId];
  for (const list of ["snapshots", "feedback", "ratings"]) {
    user[list] = user[list].filter((row) => row.userId !== userId);
  }
  writeUser();
}

export function getAlbumScores(keys) {
  return fresh(cache.albums, keys);
}

export function saveAlbumScore(entry) {
  put(cache.albums, entry);
}

export function getArtistProfiles(keys) {
  return fresh(cache.artists, keys);
}

export function saveArtistProfile(entry) {
  put(cache.artists, entry);
}

export function listAlbumRecords(limit = 5000) {
  return Object.values(cache.albums)
    .filter((entry) => entry.status === "ok")
    .sort((a, b) => b.fetchedAt - a.fetchedAt)
    .slice(0, limit)
    .map((entry) => structuredClone(entry.record));
}

export function getAlbumCacheStats() {
  const stats = { ok: 0, not_found: 0, error: 0 };
  for (const entry of Object.values(cache.albums)) stats[entry.status] += 1;
  return stats;
}

export function getLatestScores() {
  return [...new Map(user.snapshots.map((row) => [row.userId, row.score])).values()];
}

export function saveAlbumRating({ userId, key, artist, album, rating }) {
  requireUser(userId);
  const existing = user.ratings.find((row) => row.userId === userId && row.key === key);
  if (existing) existing.rating = rating;
  else user.ratings.push({ userId, key, artist, album, rating });
  writeUser();
}

export function deleteAlbumRating({ userId, key }) {
  user.ratings = user.ratings.filter((row) => row.userId !== userId || row.key !== key);
  writeUser();
}

export function getUserRatings(userId, keys) {
  const wanted = new Set(keys);
  return new Map(user.ratings.filter((row) => row.userId === userId && wanted.has(row.key)).map((row) => [row.key, row.rating]));
}

// Never the viewer's own ratings, as in server/store.js.
export function getCommunityRatings(keys, excludeUserId = "") {
  const stats = new Map();
  for (const key of keys) {
    const ratings = user.ratings.filter((row) => row.key === key && row.userId !== excludeUserId).map((row) => row.rating);
    if (ratings.length) stats.set(key, { average: ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length, votes: ratings.length });
  }
  return stats;
}

export function checkDatabase() {
  return true;
}

export function closeDatabase() {}
