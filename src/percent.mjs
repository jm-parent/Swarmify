export function percent(part, total) {
  if (!Number.isFinite(part) || !Number.isFinite(total)) {
    throw new TypeError("percent: part and total must be finite numbers");
  }
  if (total === 0) throw new RangeError("percent: total must not be 0");
  const ratio = (part * 100) / total;
  return ratio;
}
