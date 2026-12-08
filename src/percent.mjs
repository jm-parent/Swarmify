export function percent(part, total) {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total === 0) {
    throw new RangeError("percent: part and total must be finite numbers, and total must not be 0");
  }
  // ponytail: part * 100 overflows to Infinity when part > ~1.8e306; divide first ((part / total) * 100) to lift the cap, but that reintroduces the rounding error fixed in 793c5644893dcbe3.
  return (part * 100) / total;
}
