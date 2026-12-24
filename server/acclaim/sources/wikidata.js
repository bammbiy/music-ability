// Wikidata, by MusicBrainz release group ID (P436): critic scores (P444),
// awards (P166), nominations (P1411) and Wikipedia coverage.

import { criticSourceFor, parseReviewScore } from "../outlets.js";

export function createWikidata(getJson) {
  async function select(sparql) {
    const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;
    const data = await getJson("wikidata", url, { headers: { Accept: "application/sparql-results+json" } });
    return data?.results?.bindings || [];
  }

  async function critics(mbid) {
    const rows = await select(`
      SELECT ?raw ?by ?byLabel WHERE {
        ?album wdt:P436 "${safeMbid(mbid)}" .
        ?album p:P444 ?statement .
        ?statement ps:P444 ?raw .
        OPTIONAL { ?statement pq:P447 ?by . }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }`);
    const reviews = new Map();
    for (const row of rows) {
      const qid = String(row.by?.value || "").split("/").pop();
      const outlet = criticSourceFor(qid, row.byLabel?.value);
      if (!outlet || reviews.has(outlet.key)) continue;
      const raw = row.raw?.value || "";
      const score = parseReviewScore(raw, outlet.scale);
      if (score !== null) reviews.set(outlet.key, { source: outlet.key, label: outlet.name, raw, score });
    }
    return [...reviews.values()];
  }

  // Recognition beyond reviews: awards and nominations (Grammy, Mercury Prize,
  // Korean Music Awards, Music Awards Japan...), how many Wikipedia language
  // editions cover the album, and the English article title for its ratings box.
  async function profile(mbid) {
    const rows = await select(`
      SELECT ?item ?links ?award ?awardLabel ?nom ?nomLabel ?enwiki WHERE {
        ?item wdt:P436 "${safeMbid(mbid)}" ; wikibase:sitelinks ?links .
        OPTIONAL { ?item wdt:P166 ?award . }
        OPTIONAL { ?item wdt:P1411 ?nom . }
        OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en,ko,ja". }
      }`);

    // A release group can map to several items (an album and its reissue);
    // keep the one covered by the most Wikipedia editions.
    const items = new Map();
    for (const row of rows) {
      const id = row.item?.value;
      if (!id) continue;
      if (!items.has(id)) items.set(id, { links: Number(row.links?.value) || 0, awards: new Map(), nominations: new Map(), enwiki: "" });
      const item = items.get(id);
      if (row.award?.value && row.awardLabel?.value) item.awards.set(row.award.value, row.awardLabel.value);
      if (row.nom?.value && row.nomLabel?.value) item.nominations.set(row.nom.value, row.nomLabel.value);
      if (row.enwiki?.value) item.enwiki = decodeURIComponent(row.enwiki.value.split("/wiki/")[1] || "").replace(/_/g, " ");
    }
    const [best] = [...items.values()].sort((a, b) => b.links - a.links);
    if (!best) return null;
    const awards = readableLabels(best.awards);
    return {
      sitelinks: best.links,
      // Sales certifications (gold, platinum) measure popularity, not acclaim.
      awards: awards.filter((label) => !isCertification(label)),
      certifications: awards.filter(isCertification),
      nominations: readableLabels(best.nominations),
      enwiki: best.enwiki
    };
  }

  return { critics, profile };
}

function safeMbid(mbid) {
  return mbid.replace(/[^0-9a-f-]/gi, "");
}

// Items without a label in our languages come back as their bare ID.
function readableLabels(labels) {
  return [...labels.values()].filter((label) => !/^Q\d+$/.test(label));
}

function isCertification(label) {
  return /\b(gold|platinum|diamond|certification|certified)\b/i.test(label);
}
