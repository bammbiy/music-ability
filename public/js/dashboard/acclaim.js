// How the albums are regarded, with the evidence behind each one.

import { clampPercent, escapeHtml, safeHttpUrl } from "../html.js";

const CREDIBILITY_LABEL = { high: "높음", medium: "보통", low: "낮음", none: "없음" };
const BASIS_LABEL = { critic: "평론 기준", audience: "청취자 평점 기준", members: "Music Ability 사용자 평가 기준", awards: "수상 기준" };
const MAX_CRITICS = 5;

export function renderAcclaim(acclaim, isSample) {
  document.querySelector("#acclaim-note").textContent = isSample
    ? "예시 데이터예요. 실제 평론지의 점수가 아니라 화면 구성을 보여 주기 위한 값이에요."
    : statusNote(acclaim);

  const { criticReviews, awards, nominations, votes } = acclaim.evidence;
  const evidence = joinPresent([
    criticReviews && `평론 ${criticReviews}건`,
    awards && `수상 ${awards}건`,
    nominations && `후보 ${nominations}건`,
    votes && `청취자 투표 ${votes.toLocaleString("ko-KR")}표`
  ]);
  const trust = document.querySelector("#acclaim-trust");
  trust.hidden = !acclaim.albumsWithData;
  trust.className = `trust is-${escapeHtml(acclaim.credibility)}`;
  trust.innerHTML = `
    <strong>신뢰도 ${CREDIBILITY_LABEL[acclaim.credibility]}</strong>
    <span>${evidence ? `근거: ${evidence}` : "근거가 아직 없어요"}. 근거가 적을수록 평단 지표가 점수에 덜 반영돼요.</span>
  `;

  document.querySelector("#acclaim-albums").innerHTML = acclaim.albums.map(albumItem).join("");
}

function statusNote({ status, albumsTotal, albumsWithData, reliableAlbums, pending }) {
  const found = `자주 듣는 앨범 ${albumsTotal}장 중 ${albumsWithData}장의 평가를 찾았어요.`;
  return {
    ready: found,
    updating: `${found} 나머지 ${pending}장은 모으는 중이고, 화면은 자동으로 갱신돼요.`,
    collecting: `앨범 ${pending}장의 평가를 모으고 있어요. 공개 API마다 요청 간격 제한이 있어서 앨범 하나에 몇 초씩 걸려요. 화면은 자동으로 갱신돼요.`,
    unreachable: "평가 데이터 사이트(MusicBrainz, Wikidata)에 연결하지 못해서 평단 지표는 점수에서 뺐어요. 한 시간 뒤에 다시 시도해요.",
    insufficient: `믿을 만한 평가가 있는 앨범이 부족해서(${albumsTotal}장 중 ${reliableAlbums}장) 평단 지표는 점수에서 뺐어요.`,
    unavailable: "평가 수집이 꺼져 있어요. 서버 설정에서 ACCLAIM_ENABLED를 확인해 주세요."
  }[status];
}

function albumItem(album) {
  const score = Math.round(album.qualityScore);
  const basis = BASIS_LABEL[album.qualityBasis];
  const facts = joinPresent([
    album.audienceVotes && `청취자 평점 ${Math.round(album.audienceScore)} (${album.audienceVotes}표)`,
    album.communityVotes && `사용자 평균 ${album.communityAverage}/10 (${album.communityVotes}명)`,
    album.sitelinks && `위키백과 ${album.sitelinks}개 언어`,
    Number.isFinite(album.popularity) && `대중성 ${clampPercent(album.popularity)}`,
    album.releaseDate && `${escapeHtml(album.releaseDate.slice(0, 4))}년`
  ]);
  const recognition = joinPresent([
    album.awards.length && `수상: ${album.awards.slice(0, 2).map(escapeHtml).join(", ")}`,
    album.nominations.length && `후보: ${album.nominations.slice(0, 2).map(escapeHtml).join(", ")}`
  ], " / ");
  const meta = joinPresent([basis, `근거 신뢰도 ${Math.round(album.confidence * 100)}%`, wikipediaLink(album)]);
  return `
    <li>
      <span class="album-score is-${escapeHtml(album.qualityBasis)}" aria-label="평가 ${score}점, ${basis}">${score}</span>
      <div>
        <strong>${escapeHtml(album.album)}${album.gem ? ' <em class="gem">숨은 명반</em>' : ""}</strong>
        <small>${joinPresent([escapeHtml(album.artist), facts])}</small>
        ${album.critics.length ? `<small class="album-critics">${criticsText(album.critics)}</small>` : ""}
        ${recognition ? `<small class="album-critics">${recognition}</small>` : ""}
        <small class="album-meta">${meta}</small>
      </div>
    </li>
  `;
}

function criticsText(critics) {
  const shown = critics.slice(0, MAX_CRITICS).map((review) => `${escapeHtml(review.label)} ${escapeHtml(review.raw)}`).join(", ");
  const rest = critics.length - MAX_CRITICS;
  return `평론 ${shown}${rest > 0 ? ` 외 ${rest}곳` : ""}`;
}

// The ratings box is CC BY-SA, so scores taken from it link to the article.
function wikipediaLink({ wikipedia, critics }) {
  if (!wikipedia || !critics.some((review) => review.via === "wikipedia")) return "";
  const url = safeHttpUrl(`https://en.wikipedia.org/wiki/${encodeURIComponent(wikipedia.replace(/ /g, "_"))}`);
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">위키백과 평가표</a>`;
}

function joinPresent(parts, separator = ", ") {
  return parts.filter(Boolean).join(separator);
}
