import test from "node:test";
import assert from "node:assert/strict";
import { createSources } from "../server/acclaim/sources.js";

const MBID = "b1392450-e666-3926-a536-22c65f834433";

function mockFetch(routes) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url);
    calls.push({ url: href, headers: options.headers || {} });
    const route = routes.find(([pattern]) => pattern.test(href));
    if (!route) return new Response("not found", { status: 404 });
    const [, body, status = 200] = route;
    if (body instanceof Error) throw body;
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const musicbrainzSearch = {
  "release-groups": [
    { id: "other", score: 100, title: "OK Computer OKNOTOK 1997 2017", "artist-credit": [{ name: "Radiohead" }] },
    { id: MBID, score: 100, title: "OK Computer", "first-release-date": "1997-05-21", "artist-credit": [{ name: "Radiohead" }] }
  ]
};
const musicbrainzDetail = { id: MBID, rating: { value: 4.65, "votes-count": 120 }, genres: [{ name: "alternative rock" }] };
const wd = (qid) => ({ value: `http://www.wikidata.org/entity/${qid}` });
const wikidata = {
  results: {
    bindings: [
      { raw: { value: "10" }, by: wd("Q721140"), byLabel: { value: "Pitchfork" } },
      { raw: { value: "5" }, by: wd("Q31181"), byLabel: { value: "AllMusic" } },
      { raw: { value: "A-" }, by: wd("Q1397563"), byLabel: { value: "Robert Christgau" } },
      { raw: { value: "94" }, by: wd("Q48989591"), byLabel: { value: "Album of the Year" } },
      { raw: { value: "8.2" }, by: wd("Q99999"), byLabel: { value: "Spin" } },
      { raw: { value: "9/10" }, by: wd("Q37312"), byLabel: { value: "IMDb" } },
      { raw: { value: "97%" }, by: wd("Q105584"), byLabel: { value: "Rotten Tomatoes" } },
      { raw: { value: "4/5" }, by: wd("Q12345"), byLabel: { value: "Q12345" } }
    ]
  }
};

test("artist profiles carry genres by votes, country and listeners", { timeout: 20000 }, async () => {
  const id = "89e95aa3-bd49-4af3-9c87-0d88b2093bb0";
  const mock = mockFetch([
    [/ws\/2\/artist\/\?/, { artists: [{ id, name: "wave to earth", score: 100, country: "KR" }] }],
    [/ws\/2\/artist\/89e95aa3/, { id, country: "KR", genres: [{ name: "pop", count: 1 }, { name: "indie rock", count: 5 }, { name: "wrong", count: 0 }] }],
    [/popularity\/artist/, [{ artist_mbid: id, total_user_count: 4200 }]]
  ]);
  try {
    const { status, record } = await createSources({ pace: 0 }).collectArtist({ key: "wave to earth", artist: "wave to earth" });
    assert.equal(status, "ok");
    assert.deepEqual([record.genres, record.country, record.listeners], [["indie rock", "pop"], "KR", 4200]);
  } finally {
    mock.restore();
  }
});

test("artists sharing a name are told apart by the album played", async () => {
  const credit = (id) => [{ name: "Silica Gel", artist: { id, name: "Silica Gel" } }];
  const mock = mockFetch([
    [/artist\/\?/, { artists: [{ id: "es", name: "Silica Gel", score: 100, country: "ES" }, { id: "kr", name: "Silica Gel", score: 98, country: "KR" }] }],
    [/release-group\/\?/, { "release-groups": [{ id: "rg", score: 100, title: "POWER ANDRE 99", "artist-credit": credit("kr") }] }],
    [/artist\/kr/, { id: "kr", country: "KR", genres: [] }],
    [/artist\/es/, { id: "es", country: "ES", genres: [] }],
    [/popularity\/artist/, []]
  ]);
  try {
    const { record } = await createSources({ pace: 0 }).collectArtist({ key: "silica gel", artist: "Silica Gel", album: "POWER ANDRE 99" });
    assert.equal(record.country, "KR");
  } finally {
    mock.restore();
  }
});

test("requests to one host are spaced and a busy answer is retried", { timeout: 20000 }, async () => {
  const times = [];
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    times.push(Date.now());
    return times.length === 1 ? new Response("busy", { status: 503 }) : new Response(JSON.stringify({ artists: [] }));
  };
  try {
    const { status } = await createSources().collectArtist({ key: "x", artist: "X" });
    assert.equal(status, "not_found");
    assert.equal(times.length, 2);
    assert.ok(times[1] - times[0] >= 2000, `waited ${times[1] - times[0]}ms`);
  } finally {
    globalThis.fetch = original;
  }
});

test("collects identity, critic scores and ratings from open sources", { timeout: 20000 }, async () => {
  const mock = mockFetch([
    [/musicbrainz\.org\/ws\/2\/release-group\/\?/, musicbrainzSearch],
    [/musicbrainz\.org\/ws\/2\/release-group\/b1392450/, musicbrainzDetail],
    [/query\.wikidata\.org.*P166/, {
      results: {
        bindings: [
          { item: wd("Q202996"), links: { value: "44" }, award: wd("Q1"), awardLabel: { value: "Grammy Award for Best Alternative Music Album" }, enwiki: { value: "https://en.wikipedia.org/wiki/OK_Computer" } },
          { item: wd("Q202996"), links: { value: "44" }, award: wd("Q2"), awardLabel: { value: "RIAA platinum certification" }, nom: wd("Q3"), nomLabel: { value: "Grammy Award for Album of the Year" } },
          { item: wd("Q33328630"), links: { value: "3" } }
        ]
      }
    }],
    [/query\.wikidata\.org/, wikidata],
    [/en\.wikipedia\.org/, { query: { pages: [{ revisions: [{ slots: { main: { content: "{{Music ratings\n| MC = 100/100<ref>x</ref>\n| rev1 = [[AllMusic]]\n| rev1score = {{Rating|5|5}}\n| rev2 = ''[[Q (magazine)|Q]]''\n| rev2score = {{Rating|5|5}}\n}}" } } }] }] } }],
    [/api\.listenbrainz\.org/, [{ release_group_mbid: MBID, total_listen_count: 900000, total_user_count: 15000 }]],
    [/api\.discogs\.com\/database\/search/, { results: [{ id: 21491, title: "Radiohead - OK Computer", community: { have: 90000, want: 30000 } }] }],
    [/api\.discogs\.com\/masters\/21491/, { main_release: 4950798 }],
    [/api\.discogs\.com\/releases\/4950798/, { community: { rating: { average: 4.6, count: 5000 } } }],
    [/ws\.audioscrobbler\.com/, { album: { listeners: "3000000", playcount: "150000000" } }]
  ]);
  try {
    const sources = createSources({ pace: 0, contact: "dev@example.com", discogsToken: "t", lastfmKey: "k" });
    const { status, partial, record } = await sources.collect({ key: "radiohead::ok computer", artist: "Radiohead", album: "OK Computer" });

    assert.equal(status, "ok");
    assert.equal(partial, false);
    assert.equal(record.mbid, MBID, "picks the exact title match, not the reissue");
    assert.equal(record.releaseDate, "1997-05-21");
    assert.equal(record.musicbrainz.rating, 93);
    // Film/game outlets and unknown reviewers are dropped; Spin's bare "8.2" has no known scale.
    assert.deepEqual(record.critics.filter((review) => !review.via).map((review) => [review.source, review.score]), [["pitchfork", 100], ["allmusic", 100], ["robert christgau", 90], ["album of the year", 94]]);
    assert.equal(record.discogs.rating, 92);
    assert.equal(record.discogs.have, 90000);
    assert.equal(record.lastfm.listeners, 3000000);
    assert.deepEqual(record.sources, ["musicbrainz", "wikidata", "wikipedia", "listenbrainz", "discogs", "lastfm"]);
    assert.deepEqual(record.recognition.awards, ["Grammy Award for Best Alternative Music Album"]);
    assert.deepEqual(record.recognition.certifications, ["RIAA platinum certification"]);
    assert.deepEqual(record.recognition.nominations, ["Grammy Award for Album of the Year"]);
    assert.equal(record.recognition.sitelinks, 44);
    assert.equal(record.wikipedia.title, "OK Computer");
    // Wikipedia adds Metacritic and Q; AllMusic is already known from Wikidata.
    assert.ok(record.critics.some((review) => review.source === "metacritic" && review.score === 100));
    assert.ok(record.critics.some((review) => review.source === "q" && review.via === "wikipedia"));
    assert.equal(record.critics.filter((review) => review.source === "allmusic").length, 1);
    assert.equal(record.listenbrainz.users, 15000);

    const mbCall = mock.calls.find((call) => call.url.includes("musicbrainz"));
    assert.match(mbCall.headers["User-Agent"], /MusicAbility\/0\.1 \( dev@example\.com \)/);
    const discogsCall = mock.calls.find((call) => call.url.includes("discogs"));
    assert.equal(discogsCall.headers.Authorization, "Discogs token=t");
  } finally {
    mock.restore();
  }
});

test("reports not_found when no source knows the album", { timeout: 20000 }, async () => {
  const mock = mockFetch([[/musicbrainz\.org/, { "release-groups": [] }]]);
  try {
    const { status } = await createSources({ pace: 0 }).collect({ key: "x::y", artist: "Nobody", album: "Nothing" });
    assert.equal(status, "not_found");
  } finally {
    mock.restore();
  }
});

test("reports error when the network fails, so it is retried sooner", { timeout: 20000 }, async () => {
  const mock = mockFetch([[/musicbrainz\.org/, new TypeError("fetch failed")]]);
  try {
    const { status, error } = await createSources({ pace: 0 }).collect({ key: "x::y", artist: "A", album: "B" });
    assert.equal(status, "error");
    assert.match(error, /musicbrainz/);
  } finally {
    mock.restore();
  }
});

test("falls back to the artist catalog when names and titles are written differently", { timeout: 30000 }, async () => {
  const mock = mockFetch([
    [/musicbrainz\.org\/ws\/2\/release-group\/\?/, { "release-groups": [] }],
    [/musicbrainz\.org\/ws\/2\/artist\//, {
      artists: [
        { id: "son", score: 100, name: "[Hikaru Utada’s son]" },
        { id: "a-jang", score: 100, name: "장범준", "sort-name": "Jang, Beom June", aliases: [{ name: "Jang Beom June" }] }
      ]
    }],
    [/release-group\?.*artist=a-jang/, {
      "release-group-count": 3,
      "release-groups": [
        { id: "rg-3", title: "장범준 3집", "primary-type": "Album", "first-release-date": "2019-03-21" },
        { id: "rg-1", title: "장범준 1집", "primary-type": "Album", "first-release-date": "2014-08-19" },
        { id: "rg-s", title: "아파트", "primary-type": "Single", "first-release-date": "2024-11-13" }
      ]
    }],
    [/musicbrainz\.org\/ws\/2\/release-group\/rg-1/, { rating: { value: 4, "votes-count": 3 } }],
    [/query\.wikidata\.org/, { results: { bindings: [] } }]
  ]);
  try {
    const sources = createSources({ pace: 0 });
    const { status, record } = await sources.collect({ key: "k", artist: "Jang Beom June", album: "Jang Beom June 1st Album" });
    assert.equal(status, "ok");
    assert.equal(record.mbid, "rg-1");
    assert.equal(record.releaseDate, "2014-08-19");

    // A second album by the same artist reuses the cached catalog.
    const before = mock.calls.filter((call) => call.url.includes("/artist/")).length;
    await sources.collect({ key: "k3", artist: "Jang Beom June", album: "Jang Beom June 3rd Album" });
    const after = mock.calls.filter((call) => call.url.includes("/artist/")).length;
    assert.equal(after, before);
  } finally {
    mock.restore();
  }
});

test("retries when MusicBrainz asks to slow down", { timeout: 20000 }, async () => {
  let calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("musicbrainz")) {
      calls += 1;
      if (calls === 1) return new Response("slow down", { status: 503, headers: { "Retry-After": "1" } });
      return new Response(JSON.stringify({ "release-groups": [], artists: [] }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const { status } = await createSources({ pace: 0 }).collect({ key: "a::b", artist: "A", album: "B" });
    assert.equal(status, "not_found");
    assert.ok(calls >= 2);
  } finally {
    globalThis.fetch = original;
  }
});

test("a blocked optional source marks the result partial so it is retried sooner", { timeout: 20000 }, async () => {
  const mock = mockFetch([
    [/musicbrainz\.org\/ws\/2\/release-group\/\?/, musicbrainzSearch],
    [/musicbrainz\.org\/ws\/2\/release-group\/b1392450/, musicbrainzDetail],
    [/query\.wikidata\.org.*P166/, { results: { bindings: [{ item: wd("Q202996"), links: { value: "44" }, enwiki: { value: "https://en.wikipedia.org/wiki/OK_Computer" } }] } }],
    [/query\.wikidata\.org/, { results: { bindings: [] } }],
    [/en\.wikipedia\.org/, new TypeError("fetch failed")]
  ]);
  try {
    const { status, partial, error } = await createSources({ pace: 0 }).collect({ key: "k", artist: "Radiohead", album: "OK Computer" });
    assert.equal(status, "ok");
    assert.equal(partial, true);
    assert.match(error, /wikipedia/);
  } finally {
    mock.restore();
  }
});
