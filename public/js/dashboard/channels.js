// Genre channels: the mixer faders and the sub-genre tags under them.

import { clampPercent, escapeHtml } from "../html.js";

// Fader colors in channel order; the trend chart uses the same ones.
export const CAP_COLORS = ["blue", "yellow", "green", "red", "white", "purple", "orange", "grey"];

let drawnChannels = "";

export function renderGenreSource({ pending, genres }) {
  const note = document.querySelector("#genre-source");
  note.hidden = !pending && !genres;
  note.textContent = pending
    ? `아티스트 ${pending}명의 장르와 인지도를 MusicBrainz와 ListenBrainz에서 찾고 있어요. 다 찾으면 점수가 바뀔 수 있어요.`
    : genres ? `음악 서비스가 장르를 알려 주지 않은 아티스트 ${genres}명은 MusicBrainz 장르를 썼어요.` : "";
}

// Redraws only when the genres changed, so the faders do not jump on every poll.
export function renderChannels(buckets, enriching) {
  const next = JSON.stringify(buckets.length ? buckets.map((bucket) => [bucket.name, bucket.percent]) : enriching);
  if (next === drawnChannels) return;
  drawnChannels = next;
  const mixer = document.querySelector("#buckets");
  if (!buckets.length) {
    mixer.innerHTML = emptyMessage(enriching);
    return;
  }
  const max = Math.max(1, ...buckets.map((bucket) => clampPercent(bucket.percent)));
  mixer.classList.add("is-off");
  mixer.innerHTML = buckets
    .map((bucket, index) => {
      const percent = clampPercent(bucket.percent);
      const level = Math.round((percent / max) * 90);
      return `
        <div class="strip" style="--level: ${level}; --cap: var(--cap-${CAP_COLORS[index % CAP_COLORS.length]})">
          <span class="strip-name">${escapeHtml(bucket.name)}</span>
          <div class="fader" role="img" aria-label="${escapeHtml(bucket.name)} ${percent}%"><span class="fader-cap"></span></div>
          <span class="strip-value">${percent}%</span>
        </div>
      `;
    })
    .join("");
  requestAnimationFrame(() => requestAnimationFrame(() => mixer.classList.remove("is-off")));
}

// Sub-genres grouped under their channel; the raw tags behind each one go in the tooltip.
export function renderTags(buckets, enriching) {
  document.querySelector("#genres").innerHTML = buckets
    .map((bucket) => `
      <div class="sub-group">
        <span class="sub-channel">${escapeHtml(bucket.name)}</span>
        <div class="scribble">${bucket.subs.map(tape).join("")}</div>
      </div>
    `)
    .join("") || emptyMessage(enriching);
}

function tape({ name, percent, tags }) {
  return `<span class="tape" title="${escapeHtml(tags.join(", "))}">${escapeHtml(name)}<small>${clampPercent(percent)}%</small></span>`;
}

function emptyMessage(enriching) {
  return `<p>${enriching ? "장르 정보를 모으고 있어요." : "장르 정보를 찾지 못했어요."}</p>`;
}
