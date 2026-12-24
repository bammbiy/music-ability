// Dashboard page: loads the analysis, hands each part to its section, and asks
// again while the server is still collecting album and artist data.

import { api, postJson } from "./api.js";
import { renderAcclaim } from "./dashboard/acclaim.js";
import { renderChannels, renderGenreSource, renderTags } from "./dashboard/channels.js";
import { renderKnobs } from "./dashboard/knobs.js";
import { bindMedia } from "./dashboard/media.js";
import { drawMeterScale, renderScore } from "./dashboard/meter.js";
import { bindParticipation, explainLocalStorage, showConsented } from "./dashboard/participation.js";
import { bindRatings, renderRatings } from "./dashboard/ratings.js";
import { renderTracks } from "./dashboard/tracks.js";
import { renderTrend } from "./dashboard/trend.js";

const POLL_INTERVAL_MS = 5000;
// 14 minutes: a first analysis can take that long, and the server keeps the
// listening data for 15.
const POLL_LIMIT = 168;

const params = new URLSearchParams(window.location.search);
const demo = params.get("demo") === "1";
const apple = params.get("provider") === "apple" && !demo;

let current = null;
let consented = false;
let pollCount = 0;

drawMeterScale();
bindRatings();
bindMedia();
bindParticipation(() => {
  consented = true;
  if (current) showRatings();
});
explainLocalStorage().catch(console.error);
loadAnalysis();

async function loadAnalysis() {
  try {
    const response = await requestAnalysis();
    if (!response.ok) throw new Error(`analysis request failed: ${response.status}`);
    render(await response.json());
  } catch (error) {
    document.querySelector("#listener-label").textContent = "불러오지 못함";
    document.querySelector("#summary").textContent = "청취 기록을 불러오지 못했어요. 처음 화면에서 다시 로그인하거나 예시 결과를 열어 보세요.";
    console.error(error);
  }
}

async function requestAnalysis() {
  if (!apple) return api(`/api/analysis${demo ? "?demo=1" : ""}`);
  const response = await postJson("/api/apple/analysis", { musicUserToken: sessionStorage.getItem("appleMusicUserToken") });
  // The server has the listening data now; a request that never arrived can be retried.
  sessionStorage.removeItem("appleMusicUserToken");
  return response;
}

async function pollAnalysis() {
  pollCount += 1;
  try {
    const response = await api("/api/analysis?cached=1");
    if (response.ok) render(await response.json());
  } catch (error) {
    console.error(error);
  }
}

function render(data) {
  current = data;
  const isSample = data.source === "demo";
  const enriching = data.enrichment.pending > 0;
  if (data.ratingsEnabled) {
    consented = true;
    showConsented();
  }

  renderScore(data, enriching);
  renderChannels(data.buckets, enriching);
  renderGenreSource(data.enrichment);
  renderTags(data.buckets, enriching);
  renderKnobs(data.metrics, data.weights, data.acclaim, enriching);
  renderAcclaim(data.acclaim, isSample);
  showRatings();
  renderTracks(data.topTracks);
  renderTrend(data.trend, data.buckets, isSample);

  const collecting = enriching || data.trend.pending > 0 || ["collecting", "updating"].includes(data.acclaim.status);
  if (collecting && !demo && pollCount < POLL_LIMIT) setTimeout(pollAnalysis, POLL_INTERVAL_MS);
}

function showRatings() {
  renderRatings(current.listenedAlbums, { enabled: consented, isSample: current.source === "demo" });
}
