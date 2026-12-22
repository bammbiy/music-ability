// Files the engine loaded before starting the server, by file name.
export const files = new Map();

export function existsSync() {
  return false;
}

export function readFileSync(path) {
  const name = String(path).split("/").pop();
  if (!files.has(name)) throw new Error(`ENOENT: ${name}`);
  return files.get(name);
}

// The pages themselves are served by the native app, never by the server code.
export async function readFile(path) {
  throw new Error(`ENOENT: ${path}`);
}
