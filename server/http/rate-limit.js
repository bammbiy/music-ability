// Fixed-window request limits per IP address, kept in memory.

const WINDOW_MS = 60 * 1000;
export const RETRY_AFTER_SECONDS = WINDOW_MS / 1000;

const windows = new Map();

export function allowRequest(req, pathname) {
  const limit = limitFor(pathname, req.method);
  if (!limit) return true;
  const key = `${limit.group}:${req.socket.remoteAddress || "unknown"}`;
  const now = Date.now();
  const entry = windows.get(key);
  if (!entry || entry.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit.max;
}

export function sweepRateLimits(now) {
  for (const [key, entry] of windows) {
    if (entry.resetAt <= now) windows.delete(key);
  }
}

function limitFor(pathname, method) {
  if (pathname === "/api/media") return { group: "media", max: 30 };
  if (pathname === "/login" || pathname === "/callback") return { group: "auth", max: 20 };
  if (pathname.startsWith("/api/") && method === "POST") return { group: "post", max: 30 };
  if (pathname === "/api/analysis") return { group: "analysis", max: 40 };
  return null;
}
