// Music news for the dashboard: YouTube search plus the configured RSS and
// Atom feeds. A source that fails is left out.

import { EXTERNAL_FETCH_TIMEOUT_MS, NEWS_RSS_URLS, SOCIAL_FEED_URLS, YOUTUBE_API_KEY } from "./config.js";

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 500;
const MAX_FEED_CHARS = 2 * 1024 * 1024;
const MAX_ITEMS_PER_FEED = 10;
const MAX_FEED_ITEMS = 20;
const cache = new Map();

export async function searchMedia(query) {
  const key = query.toLowerCase();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.payload;

  const [youtube, news, social] = await Promise.all([
    searchYouTube(query),
    readFeeds(NEWS_RSS_URLS, "article"),
    readFeeds(SOCIAL_FEED_URLS, "social")
  ]);
  const payload = {
    query,
    items: [...youtube, ...news, ...social].sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0)),
    configured: {
      youtube: Boolean(YOUTUBE_API_KEY),
      news: NEWS_RSS_URLS.length > 0,
      social: SOCIAL_FEED_URLS.length > 0
    }
  };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { payload, expiresAt: Date.now() + CACHE_TTL_MS });
  return payload;
}

export function sweepMediaCache(now) {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
}

async function searchYouTube(query) {
  if (!YOUTUBE_API_KEY) return [];
  const endpoint = new URL("https://www.googleapis.com/youtube/v3/search");
  endpoint.searchParams.set("part", "snippet");
  endpoint.searchParams.set("q", query);
  endpoint.searchParams.set("type", "video");
  endpoint.searchParams.set("order", "date");
  endpoint.searchParams.set("maxResults", "6");
  endpoint.searchParams.set("relevanceLanguage", "ko");
  endpoint.searchParams.set("key", YOUTUBE_API_KEY);

  let payload;
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) });
    if (!response.ok) return [];
    payload = await response.json();
  } catch {
    return [];
  }
  return (payload.items || []).filter((item) => item.id?.videoId).map((item) => ({
    type: "video",
    source: "YouTube",
    title: item.snippet?.title || "YouTube video",
    description: stripMarkup(item.snippet?.description || ""),
    url: `https://www.youtube.com/watch?v=${encodeURIComponent(item.id.videoId)}`,
    image: safeHttpUrl(item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url),
    publishedAt: item.snippet?.publishedAt || null,
    author: item.snippet?.channelTitle || ""
  }));
}

async function readFeeds(urls, type) {
  const results = await Promise.all(urls.map(async (feedUrl) => {
    try {
      const response = await fetch(feedUrl, {
        headers: { Accept: "application/rss+xml, application/atom+xml, application/xml" },
        signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS)
      });
      if (!response.ok) return [];
      const xml = (await response.text()).slice(0, MAX_FEED_CHARS);
      return parseFeed(xml, feedUrl, type);
    } catch {
      return [];
    }
  }));
  return results.flat().slice(0, MAX_FEED_ITEMS);
}

function parseFeed(xml, sourceUrl, type) {
  const blocks = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((match) => match[0]);
  const source = new URL(sourceUrl).hostname.replace(/^www\./, "");
  return blocks.slice(0, MAX_ITEMS_PER_FEED).map((block) => {
    const title = stripMarkup(decodeXml(extractTag(block, "title")));
    const description = stripMarkup(decodeXml(extractTag(block, "description") || extractTag(block, "summary")));
    const link = safeHttpUrl(decodeXml(extractTag(block, "link") || block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || ""));
    const publishedAt = extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated") || null;
    return { type, source, title, description, url: link, image: null, publishedAt, author: source };
  }).filter((item) => item.title && item.url);
}

function extractTag(xml, tag) {
  return xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"))?.[1]?.trim() || "";
}

function stripMarkup(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
}

function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function safeHttpUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
