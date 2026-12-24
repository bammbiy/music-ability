import { escapeHtml } from "../html.js";

export function renderTracks(tracks) {
  document.querySelector("#tracks").innerHTML = tracks
    .map((track, index) => `
      <li>
        <span class="cue-num">${index + 1}</span>
        <div>
          <strong>${escapeHtml(track.name)}</strong>
          <small>${escapeHtml(track.artist || "아티스트 정보 없음")}</small>
        </div>
      </li>
    `)
    .join("") || `<li class="empty">아직 자주 들은 트랙이 없어요.</li>`;
}
