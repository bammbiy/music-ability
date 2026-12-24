// In-memory login sessions and the two signed cookies: ma_session points at a
// session, ma_apple identifies a browser that uses Apple Music.

import { randomBytes } from "node:crypto";
import { COOKIE_SECURE } from "./config.js";
import { safeEqual, sign } from "./identity.js";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_SESSION_TTL_MS = 15 * 60 * 1000;
const APPLE_DEVICE_TTL_SECONDS = 365 * 24 * 60 * 60;

const SESSION_COOKIE = { name: "ma_session", path: "/" };
const APPLE_COOKIE = { name: "ma_apple", path: "/api" };

const sessions = new Map();

export function getSession(req) {
  const session = sessions.get(readSignedCookie(req, SESSION_COOKIE));
  if (!session || isExpired(session, Date.now())) return null;
  session.lastSeenAt = Date.now();
  return session;
}

export function getOrCreateSession(req, res) {
  return getSession(req) || createSession(res);
}

export function createSession(res, data = {}) {
  const session = { ...data, id: randomBytes(24).toString("hex"), lastSeenAt: Date.now() };
  sessions.set(session.id, session);
  setSignedCookie(res, SESSION_COOKIE, session.id, SESSION_TTL_MS / 1000);
  return session;
}

export function deleteSession(session) {
  sessions.delete(session.id);
}

export function sweepSessions(now) {
  for (const session of sessions.values()) {
    if (isExpired(session, now)) deleteSession(session);
  }
}

// Apple gives no stable account id, and the Music User Token changes when it
// is renewed. A long-lived random id in a signed cookie keeps consent and
// ratings for the same browser instead.
export function getOrCreateAppleDeviceId(req, res) {
  const existing = readSignedCookie(req, APPLE_COOKIE);
  if (existing) return existing;
  const id = randomBytes(24).toString("hex");
  setSignedCookie(res, APPLE_COOKIE, id, APPLE_DEVICE_TTL_SECONDS);
  return id;
}

export function clearCookies(res) {
  setCookie(res, SESSION_COOKIE, "", 0);
  setCookie(res, APPLE_COOKIE, "", 0);
}

function isExpired(session, now) {
  const idleLimit = session.accessToken || session.userId ? SESSION_TTL_MS : PENDING_SESSION_TTL_MS;
  return now - session.lastSeenAt > idleLimit;
}

// The Apple signature covers a prefix, so one cookie never passes as the other.
function signatureFor(cookie, id) {
  return sign(cookie === APPLE_COOKIE ? `apple:${id}` : id);
}

function readSignedCookie(req, cookie) {
  const match = (req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${cookie.name}=([^;]+)`));
  if (!match) return null;
  const [id, signature] = match[1].split(".");
  return id && signature && safeEqual(signatureFor(cookie, id), signature) ? id : null;
}

function setSignedCookie(res, cookie, id, maxAgeSeconds) {
  setCookie(res, cookie, `${id}.${signatureFor(cookie, id)}`, maxAgeSeconds);
}

function setCookie(res, { name, path }, value, maxAgeSeconds) {
  res.appendHeader("Set-Cookie", `${name}=${value}; HttpOnly; SameSite=Lax; Path=${path}; Max-Age=${maxAgeSeconds}${COOKIE_SECURE ? "; Secure" : ""}`);
}
