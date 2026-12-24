// Names as database keys, so the same artist or album matches across services.

export function normalizeKey(value) {
  const text = String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s*[([].*?(remaster|deluxe|edition|version|expanded|anniversary|explicit|bonus).*?[)\]]/g, "")
    .replace(/\s+-\s+(single|ep)$/i, "");
  // Titles made only of symbols ("÷", "★") keep them, or they would vanish.
  return text.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || text.trim();
}

export function albumKey(artist, album) {
  const a = normalizeKey(artist);
  const b = normalizeKey(album);
  return a && b ? `${a}::${b}` : "";
}
