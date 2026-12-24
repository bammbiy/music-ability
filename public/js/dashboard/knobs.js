// The knobs: one per metric, with its share of the score.

import { clampPercent, escapeHtml } from "../html.js";

const METRICS = {
  diversity: { name: "장르 다양성", help: "여러 장르를 고르게 들을수록 높아요." },
  detailDepth: { name: "감상 깊이", help: "세부 장르와 여러 앨범을 들을수록 높아요." },
  discovery: { name: "발견 성향", help: "덜 알려진 아티스트를 많이 들을수록 높아요." },
  concentration: { name: "취향 확장성", help: "한 아티스트에 몰리지 않을수록 높아요." },
  newReleaseSense: { name: "신보 감도", help: "최근 6개월 안에 나온 음악을 들을수록 높아요." },
  criticTaste: { name: "평단 감각", help: "평론가, 음악상, 청취자 커뮤니티가 높게 평가한 앨범을 들을수록 높아요." },
  hiddenGems: { name: "숨은 명반 발굴", help: "평단 평가는 높은데 덜 알려진 앨범을 들을수록 높아요." },
  mainstream: { name: "대중성", help: "인기 있는 곡을 많이 들을수록 높아요." }
};

export function renderKnobs(metrics, weights, acclaim, enriching) {
  const acclaimWaiting = {
    collecting: "평론 점수를 모으는 중이에요.",
    unreachable: "평론 데이터에 연결하지 못했어요.",
    unavailable: "평론 점수 수집이 꺼져 있어요."
  }[acclaim.status] || "평론 점수가 있는 앨범이 부족해요.";
  const waitingFor = (key) => {
    if (key === "criticTaste" || key === "hiddenGems") return acclaimWaiting;
    if (key === "newReleaseSense") return "발매일을 아는 곡이 없어요.";
    const what = key === "discovery" || key === "mainstream" ? "아티스트 인지도" : "장르";
    return enriching ? `${what} 자료를 모으는 중이에요.` : `${what} 자료가 부족해요.`;
  };
  document.querySelector("#metrics").innerHTML = Object.entries(METRICS)
    .filter(([key]) => key in metrics)
    .map(([key, info]) => {
      const ready = Number.isFinite(metrics[key]);
      const value = ready ? clampPercent(metrics[key]) : 0;
      const weight = weights[key];
      const weightText = key === "mainstream" ? "점수에 반영 안 함" : Number.isFinite(weight) ? `점수에 ${weight}% 반영` : "아직 반영 안 함";
      return `
        <div class="knob-cell${ready ? "" : " is-empty"}">
          <div class="knob" style="--v: ${value}" role="img" aria-label="${escapeHtml(info.name)} ${ready ? value : "데이터 없음"}"></div>
          <span class="knob-value">${ready ? value : "–"}</span>
          <span class="knob-name">${escapeHtml(info.name)}</span>
          <span class="knob-help">${escapeHtml(ready ? info.help : waitingFor(key))}</span>
          <span class="knob-weight">${escapeHtml(weightText)}</span>
        </div>
      `;
    })
    .join("");
}
