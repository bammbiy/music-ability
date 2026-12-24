// Secrets and what is signed or hashed with them: cookies and anonymous user IDs.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { APP_MODE, IS_PRODUCTION, SESSION_SECRET, USER_HASH_SECRET } from "./config.js";
import { getSetting, saveSetting } from "./store.js";

const MIN_SECRET_LENGTH = 32;
const sessionSecret = APP_MODE ? installedAppSecret() : webServerSecret();
const userHashSecret = USER_HASH_SECRET || sessionSecret;

export function sign(value) {
  return createHmac("sha256", sessionSecret).update(value).digest("hex").slice(0, 32);
}

// The only form in which a provider account is ever stored.
export function hashProviderAccount(provider, accountId) {
  return `${provider}:${createHmac("sha256", userHashSecret).update(`${provider}:${accountId}`).digest("hex").slice(0, 32)}`;
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

// An installed app makes its own secret once, so the anonymous user ID (and
// the consent and ratings under it) stays the same after a restart.
function installedAppSecret() {
  const saved = getSetting("sessionSecret");
  if (saved) return saved;
  const secret = randomBytes(32).toString("hex");
  saveSetting("sessionSecret", secret);
  return secret;
}

function webServerSecret() {
  const placeholder = SESSION_SECRET.startsWith("change_this");
  if (!placeholder && SESSION_SECRET.length >= MIN_SECRET_LENGTH) return SESSION_SECRET;
  if (IS_PRODUCTION) {
    throw new Error(`SESSION_SECRET must be set to a random value of at least ${MIN_SECRET_LENGTH} characters in production.`);
  }
  console.warn("SESSION_SECRET is missing or weak; using a random per-process secret (sessions reset on restart).");
  return randomBytes(32).toString("hex");
}
