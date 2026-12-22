import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const databasePath = process.env.DATABASE_PATH || join(process.cwd(), "data", "music-ability.sqlite");
mkdirSync(dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    consented_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS analysis_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    score INTEGER NOT NULL,
    metrics_json TEXT NOT NULL,
    buckets_json TEXT NOT NULL,
    genres_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS album_scores (
    album_key TEXT PRIMARY KEY,
    artist TEXT NOT NULL,
    album TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ok', 'not_found', 'error')),
    record_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  -- Public facts about artists (genres, listener counts); nothing about users.
  CREATE TABLE IF NOT EXISTS artist_profiles (
    artist_key TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('ok', 'not_found', 'error')),
    record_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  -- Installed apps only: the app's own settings (Spotify client ID, local secret).
  CREATE TABLE IF NOT EXISTS app_settings (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS album_ratings (
    user_id TEXT NOT NULL,
    album_key TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 10),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, album_key),
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS album_ratings_by_album ON album_ratings (album_key);

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
  );
`);

// Feedback added before snapshot links existed has no snapshot_id column.
if (!database.prepare("PRAGMA table_info(feedback)").all().some((column) => column.name === "snapshot_id")) {
  database.exec("ALTER TABLE feedback ADD COLUMN snapshot_id INTEGER REFERENCES analysis_snapshots(id) ON DELETE SET NULL");
}

export function getSetting(name) {
  return database.prepare("SELECT value FROM app_settings WHERE name = ?").get(name)?.value ?? null;
}

export function saveSetting(name, value) {
  database.prepare("INSERT INTO app_settings (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value").run(name, value);
}

export function saveConsent({ userId, provider, consentedAt }) {
  const statement = database.prepare(`
    INSERT INTO users (user_id, provider, consented_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      provider = excluded.provider,
      consented_at = excluded.consented_at,
      updated_at = excluded.updated_at
  `);
  statement.run(userId, provider, consentedAt, consentedAt, consentedAt);
}

// Returns the new snapshot id so feedback can point at the result it rates.
export function saveAnalysisSnapshot({ userId, provider, analysis }) {
  const createdAt = new Date().toISOString();
  return Number(database.prepare(`
    INSERT INTO analysis_snapshots
      (user_id, provider, score, metrics_json, buckets_json, genres_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    userId,
    provider,
    analysis.score,
    JSON.stringify(analysis.metrics),
    JSON.stringify(analysis.buckets),
    JSON.stringify(analysis.genres),
    createdAt
  ).lastInsertRowid);
}

export function saveFeedback({ userId, targetType, targetId, rating, snapshotId = null }) {
  database.prepare(`
    INSERT INTO feedback (user_id, target_type, target_id, rating, created_at, snapshot_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, targetType, targetId, rating, new Date().toISOString(), snapshotId);
}

// "Does the score feel too low / right / too high?" answers joined with the
// result they were given for. Only the latest answer per snapshot counts.
export function listScoreFeedback() {
  return database.prepare(`
    SELECT f.rating, s.score, s.metrics_json
    FROM feedback AS f
    JOIN analysis_snapshots AS s ON s.id = f.snapshot_id
    WHERE f.target_type = 'score'
      AND f.id = (SELECT MAX(id) FROM feedback WHERE snapshot_id = f.snapshot_id AND target_type = 'score')
  `).all().map((row) => ({ rating: row.rating, score: row.score, metrics: JSON.parse(row.metrics_json) }));
}

export function deleteUserData(userId) {
  database.prepare("DELETE FROM users WHERE user_id = ?").run(userId);
}

export function getCollectionStats() {
  const users = database.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  const snapshots = database.prepare("SELECT COUNT(*) AS count FROM analysis_snapshots").get().count;
  const feedback = database.prepare("SELECT COUNT(*) AS count FROM feedback").get().count;
  return { users, snapshots, feedback };
}

export function getAlbumScores(keys) {
  if (keys.length === 0) return new Map();
  const now = new Date().toISOString();
  const statement = database.prepare("SELECT album_key, status, record_json FROM album_scores WHERE album_key = ? AND expires_at > ?");
  const found = new Map();
  for (const key of keys) {
    const row = statement.get(key, now);
    if (row) found.set(row.album_key, { status: row.status, record: JSON.parse(row.record_json) });
  }
  return found;
}

export function saveAlbumScore({ key, artist, album, status, record, ttlMs }) {
  const now = Date.now();
  database.prepare(`
    INSERT INTO album_scores (album_key, artist, album, status, record_json, fetched_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(album_key) DO UPDATE SET
      status = excluded.status,
      record_json = excluded.record_json,
      fetched_at = excluded.fetched_at,
      expires_at = excluded.expires_at
  `).run(key, artist, album, status, JSON.stringify(record), new Date(now).toISOString(), new Date(now + ttlMs).toISOString());
}

export function getArtistProfiles(keys) {
  const now = new Date().toISOString();
  const statement = database.prepare("SELECT status, record_json FROM artist_profiles WHERE artist_key = ? AND expires_at > ?");
  const found = new Map();
  for (const key of keys) {
    const row = statement.get(key, now);
    if (row) found.set(key, { status: row.status, record: JSON.parse(row.record_json) });
  }
  return found;
}

export function saveArtistProfile({ key, status, record, ttlMs }) {
  const now = Date.now();
  database.prepare(`
    INSERT INTO artist_profiles (artist_key, status, record_json, fetched_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(artist_key) DO UPDATE SET
      status = excluded.status,
      record_json = excluded.record_json,
      fetched_at = excluded.fetched_at,
      expires_at = excluded.expires_at
  `).run(key, status, JSON.stringify(record), new Date(now).toISOString(), new Date(now + ttlMs).toISOString());
}

export function listAlbumRecords(limit = 5000) {
  return database.prepare("SELECT record_json FROM album_scores WHERE status = 'ok' ORDER BY fetched_at DESC LIMIT ?")
    .all(limit)
    .map((row) => JSON.parse(row.record_json));
}

export function getAlbumCacheStats() {
  return database.prepare("SELECT status, COUNT(*) AS count FROM album_scores GROUP BY status").all()
    .reduce((stats, row) => ({ ...stats, [row.status]: row.count }), { ok: 0, not_found: 0, error: 0 });
}

// Latest score per user, used to place a new result within everyone else's.
export function getLatestScores() {
  return database.prepare(`
    SELECT score FROM analysis_snapshots AS s
    WHERE created_at = (SELECT MAX(created_at) FROM analysis_snapshots WHERE user_id = s.user_id)
  `).all().map((row) => row.score);
}

// One rating per user and album; rating again replaces the earlier one.
export function saveAlbumRating({ userId, key, artist, album, rating }) {
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO album_ratings (user_id, album_key, artist, album, rating, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, album_key) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at
  `).run(userId, key, artist, album, rating, now, now);
}

export function deleteAlbumRating({ userId, key }) {
  database.prepare("DELETE FROM album_ratings WHERE user_id = ? AND album_key = ?").run(userId, key);
}

export function getUserRatings(userId, keys) {
  const ratings = new Map();
  if (!userId || keys.length === 0) return ratings;
  const statement = database.prepare("SELECT rating FROM album_ratings WHERE user_id = ? AND album_key = ?");
  for (const key of keys) {
    const row = statement.get(userId, key);
    if (row) ratings.set(key, row.rating);
  }
  return ratings;
}

// Average rating and vote count per album from Music Ability users. The
// requesting user's own ratings are left out so nobody can raise their own
// score by rating the albums they listen to.
export function getCommunityRatings(keys, excludeUserId = "") {
  const stats = new Map();
  if (keys.length === 0) return stats;
  const statement = database.prepare(`
    SELECT AVG(rating) AS average, COUNT(*) AS votes FROM album_ratings
    WHERE album_key = ? AND user_id != ?
  `);
  for (const key of keys) {
    const row = statement.get(key, excludeUserId || "");
    if (row?.votes > 0) stats.set(key, { average: row.average, votes: row.votes });
  }
  return stats;
}

// Consent survives logouts: it lives in the users table, not only in the session.
export function hasConsent(userId) {
  if (!userId) return false;
  return Boolean(database.prepare("SELECT 1 FROM users WHERE user_id = ?").get(userId));
}

// Health check for the deploy platform: the database file is open and answers.
export function checkDatabase() {
  return database.prepare("SELECT 1 AS ok").get().ok === 1;
}

// Consistent copy of the live database, safe while the server is running.
export function backupDatabase(target) {
  database.prepare("VACUUM INTO ?").run(target);
}

export function closeDatabase() {
  database.close();
}
