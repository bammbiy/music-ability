export function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

export function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

export function round1(value) {
  return Math.round(value * 10) / 10;
}

// Places a count on 0-100 on a log scale: `low` or less is 0, `high` or more is 100.
// Null without a positive count.
export function logScale(count, low, high) {
  const value = Number(count);
  if (!Number.isFinite(value) || value <= 0) return null;
  const from = Math.log10(low);
  return clamp(Math.round(((Math.log10(value) - from) / (Math.log10(high) - from)) * 100));
}
