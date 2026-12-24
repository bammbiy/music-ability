// The score: VU meter, listener type and percentile.

import { clampPercent } from "../html.js";

const CENTER = { x: 120, y: 128 };
// Degrees the needle turns to each side of the middle.
const SWEEP = 50;

export function drawMeterScale() {
  const group = document.querySelector("#vu-scale");
  const point = (value, radius) => {
    const angle = (needleAngle(value) * Math.PI) / 180;
    return { x: CENTER.x + radius * Math.sin(angle), y: CENTER.y - radius * Math.cos(angle) };
  };
  const arc = (from, to, radius) => {
    const a = point(from, radius);
    const b = point(to, radius);
    return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} A ${radius} ${radius} 0 0 1 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  };

  let markup = `<path class="vu-arc" d="${arc(0, 100, 72)}"></path><path id="vu-value" class="vu-arc-value" d="${arc(0, 100, 72)}"></path><path class="vu-arc-hot" d="${arc(80, 100, 92)}"></path>`;
  for (let value = 0; value <= 100; value += 5) {
    const major = value % 20 === 0;
    const inner = point(value, major ? 82 : 86);
    const outer = point(value, 92);
    markup += `<line class="vu-tick${value >= 80 ? " is-hot" : ""}" x1="${inner.x.toFixed(1)}" y1="${inner.y.toFixed(1)}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}"></line>`;
    if (major) {
      const label = point(value, 106);
      markup += `<text class="vu-num" x="${label.x.toFixed(1)}" y="${(label.y + 4).toFixed(1)}">${value}</text>`;
    }
  }
  group.innerHTML = markup;
}

export function renderScore(data, enriching) {
  const hasScore = Number.isFinite(data.score);
  const score = clampPercent(data.score);
  document.querySelector("#score").textContent = hasScore ? String(score) : "–";
  document.querySelector("#listener-label").textContent = !hasScore && enriching ? "자료 모으는 중" : data.metrics.label;
  document.querySelector("#summary").textContent = data.summary;
  document.querySelector("#vu-needle").style.transform = `rotate(${needleAngle(score)}deg)`;
  const arc = document.querySelector("#vu-value");
  const length = arc.getTotalLength();
  arc.style.strokeDasharray = `${(length * score) / 100} ${length + 10}`;
  renderPercentile(data.percentile);
}

function needleAngle(value) {
  return -SWEEP + (value * SWEEP * 2) / 100;
}

function renderPercentile(percentile) {
  const element = document.querySelector("#percentile");
  if (!Number.isFinite(percentile)) {
    element.hidden = true;
    return;
  }
  element.hidden = false;
  element.textContent = `분석한 사람 중 상위 ${Math.max(1, 100 - clampPercent(percentile))}%`;
}
