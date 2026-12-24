// Review outlets whose scores count, and how to read those scores.

import { round1 } from "../math.js";

// Robert Christgau-style letter grades, mapped onto 0-100.
const LETTER_GRADES = {
  "A+": 100, A: 95, "A-": 90,
  "B+": 85, B: 80, "B-": 75,
  "C+": 70, C: 65, "C-": 60,
  "D+": 55, D: 50, "D-": 45,
  E: 35, F: 30
};

// Music outlets accepted from Wikidata review scores (P444), keyed by the
// Wikidata item of the reviewer (qualifier P447). Anything else is ignored:
// Wikidata also attaches film and game scores (IMDb, Rotten Tomatoes, IGN...)
// to soundtrack items, and those say nothing about music.
//
// `scale` is the maximum used when Wikidata stores a bare number without "/10"
// (for example AllMusic "4.5" means 4.5 of 5). Null means bare numbers are
// ambiguous for that outlet and are skipped; fractions and letters still work.
// Aggregators combine many reviews, so they count twice.
const CRITIC_SOURCES = {
  Q150248: { key: "metacritic", name: "Metacritic", scale: 100, weight: 2 },
  Q48989591: { key: "album of the year", name: "Album of the Year", scale: 100, weight: 2 },
  Q4778122: { key: "anydecentmusic", name: "AnyDecentMusic?", scale: 10, weight: 2 },
  Q31181: { key: "allmusic", name: "AllMusic", scale: 5, weight: 1 },
  Q721140: { key: "pitchfork", name: "Pitchfork", scale: 10, weight: 1 },
  Q33511: { key: "rolling stone", name: "Rolling Stone", scale: 5, weight: 1 },
  Q11148: { key: "the guardian", name: "The Guardian", scale: 5, weight: 1 },
  Q192632: { key: "nme", name: "NME", scale: 5, weight: 1 },
  Q5375715: { key: "encyclopedia of popular music", name: "Encyclopedia of Popular Music", scale: 5, weight: 1 },
  Q743133: { key: "scott yanow", name: "Scott Yanow", scale: 5, weight: 1 },
  Q43281: { key: "kerrang", name: "Kerrang!", scale: 5, weight: 1 },
  Q1388362: { key: "sputnikmusic", name: "Sputnikmusic", scale: 5, weight: 1 },
  Q248283: { key: "metal hammer", name: "Metal Hammer", scale: null, weight: 1 },
  Q1322364: { key: "popmatters", name: "PopMatters", scale: 10, weight: 1 },
  Q275033: { key: "entertainment weekly", name: "Entertainment Weekly", scale: null, weight: 1 },
  Q9531: { key: "bbc", name: "BBC", scale: 5, weight: 1 },
  Q18680052: { key: "soundi", name: "Soundi", scale: 5, weight: 1 },
  Q366921: { key: "helsingin sanomat", name: "Helsingin Sanomat", scale: 5, weight: 1 },
  Q109368868: { key: "thrashocore", name: "Thrashocore", scale: 10, weight: 1 },
  Q1111380: { key: "digital spy", name: "Digital Spy", scale: 5, weight: 1 }
};

// Music outlets matched by English label when their Wikidata item is not in
// the table above. Bare numbers are skipped for these (scale unknown).
const CRITIC_SOURCE_NAMES = new Set([
  "robert christgau", "slant magazine", "spin", "q", "mojo", "uncut", "consequence",
  "consequence of sound", "exclaim!", "the independent", "the observer", "the daily telegraph",
  "clash", "the line of best fit", "tiny mix tapes", "paste", "drowned in sound", "musicomh",
  "the a.v. club", "under the radar", "loud and quiet", "the skinny", "dork", "diy", "the quietus"
]);

// Other spellings of outlets in the table, as they appear on Wikipedia.
const OUTLET_ALIASES = {
  "christgau's consumer guide": "robert christgau",
  "christgau's record guide": "robert christgau",
  "the village voice (christgau)": "robert christgau",
  guardian: "the guardian",
  "rolling stone album guide": "rolling stone",
  "the rolling stone album guide": "rolling stone",
  "metacritic (critics)": "metacritic",
  anydecentmusic: "anydecentmusic",
  "anydecentmusic?": "anydecentmusic",
  "aoty": "album of the year",
  "consequence of sound": "consequence"
};

const CRITIC_SOURCES_BY_NAME = Object.fromEntries(
  Object.values(CRITIC_SOURCES).flatMap((source) => [[source.name.toLowerCase(), source], [source.key, source]])
);
const SOURCE_WEIGHT_BY_KEY = Object.fromEntries(Object.values(CRITIC_SOURCES).map((source) => [source.key, source.weight]));

export function outletWeight(key) {
  return SOURCE_WEIGHT_BY_KEY[key] || 1;
}

export function criticSourceFor(qid, label) {
  if (qid && CRITIC_SOURCES[qid]) return CRITIC_SOURCES[qid];
  const raw = outletName(label);
  const name = OUTLET_ALIASES[raw] || raw;
  if (CRITIC_SOURCES_BY_NAME[name]) return CRITIC_SOURCES_BY_NAME[name];
  if (CRITIC_SOURCE_NAMES.has(name)) return { key: name, name: label, scale: null, weight: 1 };
  return null;
}

// Wikipedia's ratings box only lists professional outlets (editors enforce it),
// so outlets outside our table are still accepted there, as long as the score
// carries its own scale ("7/10", "B+").
export function wikipediaOutletFor(label) {
  const known = criticSourceFor(null, label);
  if (known) return known;
  const name = outletName(label);
  if (!name || name.length > 60) return null;
  return { key: name, name: String(label).trim(), scale: null, weight: 1 };
}

// Parses review score strings like "8.5/10", "4 / 5", "86/100", "73%", "A-",
// "★★★★½", and bare numbers when the outlet's scale is known.
// Returns a 0-100 number or null when the format is not understood.
export function parseReviewScore(raw, bareScale = null) {
  const value = String(raw ?? "").trim();
  if (!value) return null;

  const percent = value.match(/^(\d+(?:[.,]\d+)?)\s*%$/);
  if (percent) {
    const score = Number(percent[1].replace(",", "."));
    return score <= 100 ? round1(score) : null;
  }

  const fraction = value.match(/^(\d+(?:[.,]\d+)?)\s*(?:\/|out of)\s*(\d+(?:[.,]\d+)?)/i);
  if (fraction) {
    const score = Number(fraction[1].replace(",", "."));
    const max = Number(fraction[2].replace(",", "."));
    if (max > 0 && score >= 0 && score <= max) return round1((score / max) * 100);
    return null;
  }

  const letter = value.toUpperCase().replace(/[−–—]/g, "-").replace(/\s+/g, "");
  if (letter in LETTER_GRADES) return LETTER_GRADES[letter];

  const stars = [...value].filter((character) => character === "★").length;
  const half = value.includes("½") ? 0.5 : 0;
  if (stars > 0) return round1(((stars + half) / 5) * 100);

  const bare = value.match(/^(\d+(?:[.,]\d+)?)$/);
  if (bare && bareScale) {
    const score = Number(bare[1].replace(",", "."));
    return score <= bareScale ? round1((score / bareScale) * 100) : null;
  }

  return null;
}

function outletName(label) {
  return String(label || "").replace(/\s+/g, " ").trim().toLowerCase();
}
