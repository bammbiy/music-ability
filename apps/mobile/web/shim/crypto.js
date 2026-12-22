// Synchronous SHA-256 and HMAC (the browser's own are async only), checked
// against Node in tests/mobile.test.js. Random values come from the browser.

import { Bytes } from "./globals.js";

const PRIMES = [];
for (let candidate = 2; PRIMES.length < 64; candidate += 1) {
  if (PRIMES.every((prime) => candidate % prime)) PRIMES.push(candidate);
}
const fraction = (value) => Math.floor((value - Math.floor(value)) * 2 ** 32) >>> 0;
const K = PRIMES.map((prime) => fraction(Math.cbrt(prime)));
const INITIAL = PRIMES.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));
const rotate = (value, bits) => (value >>> bits) | (value << (32 - bits));

export function sha256(message) {
  const length = message.length;
  const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
  padded.set(message);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 2 ** 29));
  view.setUint32(padded.length - 4, (length * 8) >>> 0);

  const hash = Uint32Array.from(INITIAL);
  const w = new Uint32Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotate(w[i - 15], 7) ^ rotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotate(w[i - 2], 17) ^ rotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => { hash[i] += value; });
  }

  const digest = new Bytes(32);
  const out = new DataView(digest.buffer);
  hash.forEach((value, i) => out.setUint32(i * 4, value));
  return digest;
}

export function createHash(name) {
  return hasher(name, sha256);
}

export function createHmac(name, key) {
  let block = Bytes.from(key);
  if (block.length > 64) block = sha256(block);
  const pad = (value) => Bytes.from(Array.from({ length: 64 }, (_, i) => (block[i] || 0) ^ value));
  return hasher(name, (message) => sha256(Bytes.concat([pad(0x5c), sha256(Bytes.concat([pad(0x36), message]))])));
}

function hasher(name, finish) {
  if (name !== "sha256") throw new Error(`unsupported hash: ${name}`);
  const chunks = [];
  return {
    update(value) {
      chunks.push(Bytes.from(value));
      return this;
    },
    digest(encoding) {
      const digest = finish(Bytes.concat(chunks));
      return encoding ? digest.toString(encoding) : digest;
    }
  };
}

export function randomBytes(size) {
  return globalThis.crypto.getRandomValues(new Bytes(size));
}

export function timingSafeEqual(a, b) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}
