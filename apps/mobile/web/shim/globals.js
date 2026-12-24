// The few Node globals the server code uses.

globalThis.process ||= { env: {}, cwd: () => "/", once() {}, exit() {} };

class Bytes extends Uint8Array {
  toString(encoding = "utf8") {
    if (encoding === "utf8") return new TextDecoder().decode(this);
    if (encoding === "hex") return Array.from(this, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const base64 = btoa(String.fromCharCode(...this));
    if (encoding === "base64") return base64;
    if (encoding === "base64url") return base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    throw new Error(`unsupported encoding: ${encoding}`);
  }

  static from(value) {
    const source = typeof value === "string" ? new TextEncoder().encode(value) : value;
    const bytes = new Bytes(source.length);
    bytes.set(source);
    return bytes;
  }

  static concat(chunks) {
    const bytes = new Bytes(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }
}

globalThis.Buffer ||= Bytes;
export { Bytes };
