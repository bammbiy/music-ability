// Music news search.

import { api } from "../api.js";
import { escapeHtml, safeHttpUrl } from "../html.js";

const TYPE_LABEL = { video: "영상", social: "소셜", article: "기사" };

export function bindMedia() {
  const input = document.querySelector("#media-query");
  const search = () => loadMedia(input.value.trim() || input.defaultValue);
  document.querySelector("#media-form").addEventListener("submit", (event) => {
    event.preventDefault();
    search();
  });
  search();
}

async function loadMedia(query) {
  const container = document.querySelector("#media-items");
  const showMessage = (text) => { container.innerHTML = `<p class="empty">${text}</p>`; };

  showMessage("소식을 찾고 있어요.");
  const response = await api(`/api/media?q=${encodeURIComponent(query)}`);
  if (!response.ok) {
    showMessage(response.status === 429
      ? "검색을 너무 자주 했어요. 1분 뒤에 다시 찾아 주세요."
      : "소식을 불러오지 못했어요. 잠시 뒤 다시 찾아 주세요.");
    return;
  }
  const { items, configured } = await response.json();
  const linked = items.filter((item) => safeHttpUrl(item.url));
  if (!linked.length) {
    showMessage(Object.values(configured).some(Boolean)
      ? "검색 결과가 없어요. 다른 아티스트나 곡 이름으로 찾아 보세요."
      : "연결된 소식 출처가 아직 없어요. 서버에 YouTube API 키나 RSS 주소를 설정하면 여기에 보여요.");
    return;
  }
  container.innerHTML = linked.map(mediaCard).join("");
}

function mediaCard(item) {
  const image = safeHttpUrl(item.image);
  return `
    <a class="media-item" href="${escapeHtml(safeHttpUrl(item.url))}" target="_blank" rel="noopener noreferrer">
      ${image ? `<img src="${escapeHtml(image)}" alt="">` : ""}
      <small>${escapeHtml(item.source)}, ${TYPE_LABEL[item.type]}</small>
      <strong>${escapeHtml(item.title)}</strong>
      ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
    </a>
  `;
}
