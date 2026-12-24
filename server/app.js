// Starts the server and stops it cleanly.

import http from "node:http";
import { APP_MODE, HOST, PORT } from "./config.js";
import { sweepRateLimits } from "./http/rate-limit.js";
import { sweepMediaCache } from "./media.js";
import { handleRequest } from "./router.js";
import { sweepSessions } from "./sessions.js";
import { closeDatabase } from "./store.js";

const SWEEP_INTERVAL_MS = 60 * 1000;
const SHUTDOWN_LIMIT_MS = 10_000;

const server = http.createServer(handleRequest);

server.listen(PORT, HOST, () => {
  console.log(`Music Ability running at http://localhost:${PORT}`);
  if (APP_MODE === "desktop") process.send?.({ type: "ready" });
});

// Browser timers (phone apps) have no unref.
setInterval(() => {
  const now = Date.now();
  sweepSessions(now);
  sweepRateLimits(now);
  sweepMediaCache(now);
}, SWEEP_INTERVAL_MS).unref?.();

// Containers stop with SIGTERM: finish open requests, then close the database
// so the SQLite write-ahead log is folded back into the main file.
// The desktop app closes the IPC channel instead, also when it crashes.
for (const signal of ["SIGTERM", "SIGINT", ...(APP_MODE === "desktop" ? ["disconnect"] : [])]) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), SHUTDOWN_LIMIT_MS).unref();
  });
}
