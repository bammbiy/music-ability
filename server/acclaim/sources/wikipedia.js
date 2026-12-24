// English Wikipedia: the article's professional ratings box (CC BY-SA).

import { parseWikipediaRatings } from "../wikipedia.js";

export function createWikipedia(getJson) {
  return {
    async critics(title) {
      const query = new URLSearchParams({
        action: "query",
        prop: "revisions",
        rvprop: "content",
        rvslots: "main",
        redirects: "1",
        format: "json",
        formatversion: "2",
        titles: title
      });
      const data = await getJson("wikipedia", `https://en.wikipedia.org/w/api.php?${query}`);
      return parseWikipediaRatings(data?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content);
    }
  };
}
