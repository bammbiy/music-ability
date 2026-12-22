export const sep = "/";
export const join = (...parts) => normalize(parts.join("/"));
export const resolve = (...parts) => normalize(parts.join("/"));
export const extname = (path) => path.match(/\.[^./]+$/)?.[0] || "";
export const fileURLToPath = (url) => new URL(url).pathname;

function normalize(path) {
  const kept = [];
  for (const part of path.split("/")) {
    if (part === "..") kept.pop();
    else if (part && part !== ".") kept.push(part);
  }
  return `/${kept.join("/")}`;
}
