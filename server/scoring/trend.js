// How the genre mix changes between listening periods. Not part of the score.

import { sum } from "../math.js";
import { tallyGenres } from "./genre-tally.js";

// A period needs this many tracks, and genres for half of them, to be compared.
const MIN_TRACKS = 5;
const MIN_COVERAGE = 0.5;
const MAX_CHANNELS = 5;
// Smaller differences than this (percentage points) are described as steady.
const MIN_SHIFT = 5;

// Channel shares per listening period, oldest first. Periods without enough
// tracks or genres get null values instead of a guess.
export function buildTrend(periods) {
  const measured = periods.map(({ key, tracks }) => {
    const list = tracks || [];
    const { bucketWeights, covered } = tallyGenres(list.map((track) => track.artists || []));
    const enough = list.length >= MIN_TRACKS && covered >= list.length * MIN_COVERAGE;
    const total = sum([...bucketWeights.values()]);
    return { key, tracks: list.length, covered, shares: enough ? new Map([...bucketWeights].map(([name, value]) => [name, (value / total) * 100])) : null };
  });
  const usable = measured.filter((period) => period.shares);
  const base = { periods: measured.map(({ key, tracks, covered, shares }) => ({ key, tracks, covered, enough: Boolean(shares) })) };
  if (usable.length < 2) return { ...base, status: "insufficient", channels: [], rising: null, falling: null };

  const names = [...new Set(usable.flatMap((period) => [...period.shares.keys()]))];
  const first = usable[0].shares;
  const last = usable.at(-1).shares;
  const peak = (name) => Math.max(...usable.map((period) => period.shares.get(name) || 0));
  const channels = names
    .sort((a, b) => peak(b) - peak(a))
    .slice(0, MAX_CHANNELS)
    .map((name) => ({
      name,
      values: measured.map(({ shares }) => (shares ? Math.round(shares.get(name) || 0) : null)),
      change: Math.round(last.get(name) || 0) - Math.round(first.get(name) || 0)
    }))
    // Same order as the line ends in the chart.
    .sort((a, b) => Math.round(last.get(b.name) || 0) - Math.round(last.get(a.name) || 0));
  const byChange = [...channels].sort((a, b) => b.change - a.change);
  const pick = (channel) => (Math.abs(channel.change) >= MIN_SHIFT ? { name: channel.name, change: channel.change } : null);
  return {
    ...base,
    status: "ready",
    channels,
    rising: byChange[0].change > 0 ? pick(byChange[0]) : null,
    falling: byChange.at(-1).change < 0 ? pick(byChange.at(-1)) : null
  };
}
