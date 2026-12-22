// http.createServer without a network: dispatch() hands a request straight to
// the server's handler and returns what it answered.

let handler = null;

export default {
  createServer(listener) {
    handler = listener;
    return {
      listen(port, host, ready) { ready?.(); },
      close(done) { done?.(); },
      closeIdleConnections() {}
    };
  }
};

export function dispatch({ method, url, headers, body }) {
  return new Promise((resolve, reject) => {
    const reply = { status: 200, headers: {}, cookies: [], body: "" };
    const setHeader = (name, value) => {
      if (name.toLowerCase() === "set-cookie") reply.cookies.push(value);
      else reply.headers[name.toLowerCase()] = value;
    };
    const res = {
      setHeader,
      appendHeader: setHeader,
      writeHead(status, extra = {}) {
        reply.status = status;
        for (const [name, value] of Object.entries(extra)) setHeader(name, value);
      },
      end(content = "") {
        reply.body = content;
        resolve(reply);
      }
    };
    const req = {
      method,
      url,
      headers,
      socket: { remoteAddress: "app" },
      async *[Symbol.asyncIterator]() {
        if (body) yield new TextEncoder().encode(body);
      }
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}
