// Outer page of the phone apps. It runs the real server code (engine.js) and
// shows the normal web pages in a frame, so the server's sessions survive
// moving between pages. The native app only does what a web page cannot:
// HTTP requests without CORS limits, the login browser, and outside links.
//
// Page -> native: { type: "http" | "login" | "open" | "log", ... }
// Native -> page: musicAbilityHost.nativeResult(id, result)
//                 musicAbilityHost.loginCallback("?code=...&state=...")

const screen = document.querySelector("#screen");
const waiting = new Map();
let nextId = 1;

const { startEngine } = await import("./engine/engine.js").catch(fail);
const engine = await startEngine({ http: nativeHttp }).catch(fail);

window.musicAbilityHost = {
  request: (path, options) => engine.request(path, options),
  nativeResult(id, result) {
    waiting.get(id)?.(result);
    waiting.delete(id);
  },
  async loginCallback(search) {
    show(await engine.navigate(`/callback${search}`));
  }
};

screen.addEventListener("load", () => {
  screen.contentDocument.addEventListener("click", onClick);
});

if (new URLSearchParams(location.search).get("smoke") === "1") smokeTest();
else show("/index.html");

function show(path) {
  screen.contentWindow.location.replace(path === "/" ? "/index.html" : path.replace(/^\/\?/, "/index.html?"));
}

function send(message) {
  const text = JSON.stringify(message);
  if (window.MusicAbilityNative) window.MusicAbilityNative.post(text);
  else window.webkit.messageHandlers.native.postMessage(text);
}

function nativeHttp(request) {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send({ type: "http", id, ...request });
  });
}

// Pages in the frame use normal links; the ones that leave the app go native.
async function onClick(event) {
  const link = event.target.closest?.("a[href]");
  if (!link || event.defaultPrevented) return;
  const url = new URL(link.href);
  // Not .origin: it is "null" for the iOS app's own address scheme.
  if (url.host !== location.host) {
    event.preventDefault();
    if (url.protocol === "https:" || url.protocol === "http:") send({ type: "open", url: url.href });
  } else if (url.pathname === "/login") {
    event.preventDefault();
    const target = await engine.navigate("/login");
    if (target.startsWith("https://")) send({ type: "login", url: target });
    else show(target);
  } else if (url.pathname === "/") {
    event.preventDefault();
    show("/");
  }
}

function fail(error) {
  document.querySelector("#failure").hidden = false;
  screen.hidden = true;
  send({ type: "log", text: `start failed: ${error?.stack || error}` });
  throw error;
}

// Run by CI in an emulator: the demo result must render through the real
// server code, and the native HTTP bridge must answer.
async function smokeTest() {
  show("/dashboard.html?demo=1");
  let score = "";
  for (let attempt = 0; attempt < 100 && !/^\d+$/.test(score); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    score = screen.contentDocument?.querySelector("#score")?.textContent || "";
  }
  const reply = await nativeHttp({ url: "https://en.wikipedia.org/w/api.php?action=query&format=json", method: "GET", headers: {}, body: null });
  const blocked = await nativeHttp({ url: "https://example.com/", method: "GET", headers: {}, body: null });
  const ok = /^\d+$/.test(score) && reply.status > 0 && !blocked.status;
  send({ type: "log", text: `smoke ${ok ? "ok" : "failed"} score=${score} http=${reply.status} blocked=${blocked.error}` });
}
