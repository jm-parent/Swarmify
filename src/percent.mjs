export function percent(part, total) {
  if (typeof part !== "number" || !Number.isFinite(part)) {
    throw new TypeError("part must be a finite number");
  }
  if (typeof total !== "number" || !Number.isFinite(total)) {
    throw new TypeError("total must be a finite number");
  }
  if (total === 0) {
    throw new RangeError("total must not be zero");
  }
  return (part * 100) / total;
}
