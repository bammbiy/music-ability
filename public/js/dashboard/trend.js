// How the genre mix changed over a year, as a line chart and a table.

import { clampPercent, escapeHtml } from "../html.js";
import { CAP_COLORS } from "./channels.js";

const PERIOD_LABEL = { long: "1년", medium: "6개월", short: "4주" };
const SIZE = { width: 440, height: 220, left: 40, right: 18, top: 16, bottom: 30 };

let drawnTrend = "";

export function renderTrend(trend, buckets, isSample) {
  const next = JSON.stringify([trend, buckets.map((bucket) => bucket.name)]);
  if (next === drawnTrend) return;
  drawnTrend = next;
  const note = document.querySelector("#trend-note");
  const target = document.querySelector("#trend");
  if (trend.status !== "ready") {
    note.textContent = missingNote(trend);
    target.innerHTML = "";
    return;
  }

  const periods = trend.periods
    .map(({ key, enough }, index) => ({ label: PERIOD_LABEL[key], enough, index }))
    .filter((period) => period.enough);
  const channels = withColors(trend.channels, buckets).map((channel) => ({
    ...channel,
    percents: periods.map((period) => clampPercent(channel.values[period.index]))
  }));
  const labels = periods.map((period) => period.label);
  const { left, right, width } = SIZE;
  const positions = labels.map((_, index) => left + 10 + (index * (width - left - right - 10)) / (labels.length - 1));

  note.textContent = [
    isSample ? "예시 데이터예요." : "",
    trendSentence(trend, labels[0], labels.at(-1)),
    trend.pending ? `아티스트 ${trend.pending}명의 장르를 아직 찾고 있어서 그래프가 바뀔 수 있어요.` : ""
  ].filter(Boolean).join(" ");
  target.innerHTML = `
    ${chartMarkup(channels, labels, positions)}
    ${tableMarkup(channels, labels)}
    <p class="trend-foot">비중이 큰 장르 ${channels.length}개만 보여 줘요. 기간은 서로 겹쳐서 1년 안에는 최근 4주도 들어 있어요. 이 그래프는 점수에 들어가지 않아요.</p>
  `;
  bindTrend(target, positions);
}

function missingNote({ status, pending }) {
  if (status === "unsupported") return "Apple Music은 최근 들은 곡만 알려 줘서 기간을 나눠 비교할 수 없어요. Spotify로 로그인하면 볼 수 있어요.";
  if (pending) return `기간별로 비교할 장르 정보를 모으고 있어요. 남은 아티스트는 ${pending}명이에요.`;
  return "비교할 만큼 기간별 기록이나 장르 정보가 모이지 않았어요. 음악을 더 들은 뒤 다시 확인해 주세요.";
}

// A channel keeps the color it has on the mixer above.
function withColors(channels, buckets) {
  const colors = new Map(buckets.slice(0, CAP_COLORS.length).map((bucket, index) => [bucket.name, CAP_COLORS[index]]));
  const free = CAP_COLORS.slice(colors.size);
  return channels.map((channel) => ({ ...channel, color: colors.get(channel.name) || free.shift() || "grey" }));
}

function chartMarkup(channels, labels, positions) {
  const { width, height, left, right, top, bottom } = SIZE;
  const peak = Math.max(...channels.flatMap((channel) => channel.percents));
  const step = peak > 60 ? 25 : peak > 30 ? 20 : 10;
  const limit = Math.max(step, Math.ceil(peak / step) * step);
  const y = (value) => height - bottom - (value * (height - top - bottom)) / limit;

  const grid = Array.from({ length: limit / step + 1 }, (_, index) => index * step)
    .map((value) => `<line class="trend-grid" x1="${left}" x2="${width - right + 8}" y1="${y(value)}" y2="${y(value)}"/><text class="trend-tick" x="${left - 8}" y="${y(value) + 4}" text-anchor="end">${value}%</text>`)
    .join("");
  const axis = labels
    .map((label, index) => {
      const anchor = index === labels.length - 1 ? 'text-anchor="end" dx="12"' : 'text-anchor="middle"';
      return `<text class="trend-tick" x="${positions[index]}" y="${height - 8}" ${anchor}>${label}</text>`;
    })
    .join("");
  const lines = channels
    .map(({ percents, color }, row) => {
      const points = percents.map((percent, index) => [positions[index], y(percent)]);
      return `<g class="trend-line" data-row="${row}" style="--cap: var(--cap-${color})"><polyline points="${points.map((point) => point.join(",")).join(" ")}"/>${points.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="5"/>`).join("")}</g>`;
    })
    // Biggest current channel is drawn last, on top.
    .reverse()
    .join("");
  return `<svg class="trend-chart" viewBox="0 0 ${width} ${height}" aria-hidden="true"><line class="trend-cursor" y1="${top}" y2="${height - bottom}" visibility="hidden"/>${grid}${axis}${lines}</svg>`;
}

function tableMarkup(channels, labels) {
  const rows = channels.map(({ name, color, percents, change }, row) => `
    <tr data-row="${row}">
      <th scope="row"><span class="trend-key" style="--cap: var(--cap-${color})"></span>${escapeHtml(name)}</th>
      ${percents.map((percent) => `<td>${percent}%</td>`).join("")}
      <td>${change > 0 ? "+" : ""}${change}%p</td>
    </tr>`);
  return `
    <table class="trend-table">
      <thead><tr><th scope="col">장르</th>${labels.map((label) => `<th scope="col">${label}</th>`).join("")}<th scope="col">변화</th></tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>`;
}

function trendSentence(trend, from, to) {
  const { rising, falling } = trend;
  const amount = (item) => Math.abs(item.change);
  if (!rising && !falling) return `지난 ${from}과 최근 ${to}의 장르 비중이 비슷해요.`;
  const parts = [
    rising ? `${rising.name} 비중이 ${amount(rising)}%p 늘었` : "",
    falling ? `${falling.name} 비중이 ${amount(falling)}%p 줄었` : ""
  ].filter(Boolean);
  return `지난 ${from}과 비교하면 최근 ${to}에는 ${parts.join("고, ")}어요.`;
}

// Pointing at the chart marks that period's column in the table; pointing at a
// line or a table row brings that channel forward.
function bindTrend(target, positions) {
  const svg = target.querySelector("svg");
  const cursor = target.querySelector(".trend-cursor");
  const mark = (row, column) => {
    target.querySelectorAll("[data-row]").forEach((element) => {
      element.classList.toggle("is-dim", element.closest("svg") !== null && row !== null && element.dataset.row !== row);
      element.classList.toggle("is-on", row !== null && element.dataset.row === row);
    });
    target.querySelectorAll("tr").forEach((line) => [...line.cells].forEach((cell, index) => cell.classList.toggle("is-on", column !== null && index === column + 1)));
    cursor.setAttribute("visibility", column === null ? "hidden" : "visible");
    if (column !== null) ["x1", "x2"].forEach((name) => cursor.setAttribute(name, positions[column]));
  };
  svg.addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * SIZE.width;
    const column = positions.reduce((best, position, index) => (Math.abs(position - at) < Math.abs(positions[best] - at) ? index : best), 0);
    mark(event.target.closest("[data-row]")?.dataset.row ?? null, column);
  });
  target.querySelector("tbody").addEventListener("pointerover", (event) => mark(event.target.closest("[data-row]")?.dataset.row ?? null, null));
  for (const element of [svg, target.querySelector("tbody")]) element.addEventListener("pointerleave", () => mark(null, null));
}
