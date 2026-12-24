// Rating the albums one listens to. Enabled after consent.

import { postJson } from "../api.js";
import { escapeHtml } from "../html.js";

const ERROR_TEXT = {
  403: "먼저 '분석 개선에 참여하기'를 눌러 주세요.",
  409: "분석이 만료됐어요. 페이지를 새로고침한 뒤 다시 평가해 주세요."
};
const SAVE_FAILED = "저장하지 못했어요. 잠시 뒤 다시 골라 주세요.";

export function renderRatings(albums, { enabled, isSample }) {
  const canRate = enabled && !isSample;
  document.querySelector("#rate-note").textContent = ratingNote(albums, { canRate, isSample });

  // Albums with little public evidence come first: a rating helps them most.
  const ordered = [...albums].sort((a, b) => Number(Boolean(b.needsRatings)) - Number(Boolean(a.needsRatings)));
  document.querySelector("#rate-albums").innerHTML = ordered
    .map((album, index) => `
      <li>
        <div>
          <strong>${escapeHtml(album.album)}</strong>
          ${album.needsRatings ? `<span class="rate-hint" title="공개된 평론·평점이 적은 앨범이에요. 내 평가가 다른 사람의 분석에 특히 도움이 돼요.">공개 평가 적음, 평가 환영</span>` : ""}
          <small>${escapeHtml(album.artist)}${album.communityVotes ? `, 사용자 평균 ${escapeHtml(album.communityAverage)}/10 (${album.communityVotes}명)` : ""}</small>
        </div>
        <label class="sr-only" for="rate-${index}">${escapeHtml(album.album)} 평가</label>
        <select id="rate-${index}" data-key="${escapeHtml(album.key)}"${canRate ? "" : " disabled"}>${ratingOptions(album.myRating)}</select>
        <small class="rate-status" role="status"></small>
      </li>
    `)
    .join("");
}

export function bindRatings() {
  document.querySelector("#rate-albums").addEventListener("change", async ({ target: select }) => {
    const status = select.parentElement.querySelector(".rate-status");
    const rating = select.value ? Number(select.value) : null;
    select.disabled = true;
    try {
      const response = await postJson("/api/ratings", { key: select.dataset.key, rating });
      if (response.ok) status.textContent = rating ? "저장했어요." : "평가를 지웠어요.";
      else status.textContent = ERROR_TEXT[response.status] || SAVE_FAILED;
    } catch {
      status.textContent = SAVE_FAILED;
    } finally {
      select.disabled = false;
    }
  });
}

function ratingNote(albums, { canRate, isSample }) {
  if (isSample) return "예시 결과에서는 평가할 수 없어요. 로그인해서 내 청취 기록을 분석하면 평가할 수 있어요.";
  if (!canRate) return "아래 '분석 개선에 참여하기'에서 참여하면 평가할 수 있어요. 내 평가는 다른 사람의 분석에 근거로 쓰이고, 내 점수에는 반영되지 않아요.";
  const note = "10점 만점으로 평가해 주세요. 내 평가는 다른 사람의 분석에 근거로 쓰이고, 내 점수에는 반영되지 않아요. 언제든 바꾸거나 지울 수 있어요.";
  return albums.some((album) => album.needsRatings)
    ? `${note} '공개 평가 적음' 앨범은 공개된 평론과 평점이 적어서 내 평가가 특히 도움이 돼요.`
    : note;
}

function ratingOptions(selected) {
  const scores = Array.from({ length: 10 }, (_, index) => 10 - index);
  return `<option value="">평가 안 함</option>${scores.map((value) => `<option value="${value}"${selected === value ? " selected" : ""}>${value}점</option>`).join("")}`;
}
