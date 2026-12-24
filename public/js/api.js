// The phone apps have no server to call: the same server code runs in the page
// around this one (apps/mobile/web/host.js) and answers there. On the web and
// in the desktop app this is a plain fetch.
const host = findHost();

export function api(path, options) {
  return host ? host.request(path, options) : fetch(path, options);
}

export function postJson(path, payload) {
  return api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

function findHost() {
  try {
    return window.parent !== window ? window.parent.musicAbilityHost || null : null;
  } catch {
    return null;
  }
}
