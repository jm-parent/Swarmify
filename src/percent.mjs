export function percent(part, total) {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total === 0) {
    throw new RangeError("percent: part and total must be finite numbers, and total must not be 0");
  }
  return (part * 100) / total;
}
