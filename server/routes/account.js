// What a logged-in user can save or delete. Nothing is stored before consent.

import { albumKey } from "../acclaim/keys.js";
import { analyzeLastDataset } from "../analysis-service.js";
import { HttpError, readJson, sendJson } from "../http/messages.js";
import { clearCookies, deleteSession, getSession } from "../sessions.js";
import { deleteAlbumRating, deleteUserData, saveAlbumRating, saveConsent, saveFeedback } from "../store.js";

const FEEDBACK_TARGETS = new Set(["analysis", "score", "genre", "track"]);
// Feedback about the result as a whole, which weight learning needs linked to it.
const RESULT_TARGETS = new Set(["analysis", "score"]);

export function consent(req, res) {
  const session = getSession(req);
  if (!session?.userId) throw new HttpError(401, "not_authenticated");

  session.analysisConsent = true;
  const consentAt = new Date().toISOString();
  saveConsent({ userId: session.userId, provider: session.provider, consentedAt: consentAt });
  sendJson(res, { consented: true, consentAt });
}

export function disconnect(req, res) {
  const session = getSession(req);
  if (session) {
    if (session.userId) deleteUserData(session.userId);
    deleteSession(session);
  }
  clearCookies(res);
  sendJson(res, { disconnected: true, deleted: true });
}

// Only albums in the user's own current listening data can be rated, which
// keeps ratings tied to real listening and limits spam. rating: 1-10, or null
// to remove.
export async function rateAlbum(req, res) {
  const session = requireConsent(req);
  if (!session.lastDataset) throw new HttpError(409, "analysis_required");

  const payload = await readJson(req);
  const key = String(payload.key || "");
  const rating = payload.rating === null ? null : Number(payload.rating);
  if (rating !== null && !isIntegerBetween(rating, 1, 10)) throw new HttpError(400, "invalid_rating");

  const track = key && session.lastDataset.tracks.find((item) => albumKey(item.artists[0]?.name, item.album) === key);
  if (!track) throw new HttpError(400, "album_not_in_listening");

  if (rating === null) {
    deleteAlbumRating({ userId: session.userId, key });
  } else {
    saveAlbumRating({ userId: session.userId, key, artist: track.artists[0].name.slice(0, 200), album: track.album.slice(0, 300), rating });
  }
  sendJson(res, { saved: true, key, rating });
}

export async function feedback(req, res) {
  const session = requireConsent(req);
  const payload = await readJson(req);
  const targetType = String(payload.targetType || "").trim();
  const targetId = String(payload.targetId || "").trim();
  // For "score": does it feel too low (1) ... right (3) ... too high (5)?
  const rating = Number(payload.rating);
  if (!FEEDBACK_TARGETS.has(targetType) || !targetId || targetId.length > 120 || !isIntegerBetween(rating, 1, 5)) {
    throw new HttpError(400, "invalid_feedback");
  }

  let snapshotId = null;
  if (RESULT_TARGETS.has(targetType)) {
    // Consenting after the result was shown means it has not been saved yet.
    if (!session.lastSnapshotId && session.lastDataset) analyzeLastDataset(session);
    snapshotId = session.lastSnapshotId || null;
  }
  saveFeedback({ userId: session.userId, targetType, targetId, rating, snapshotId });
  sendJson(res, { saved: true, linked: Boolean(snapshotId) });
}

function requireConsent(req) {
  const session = getSession(req);
  if (!session?.userId || !session.analysisConsent) throw new HttpError(403, "consent_required");
  return session;
}

function isIntegerBetween(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}
