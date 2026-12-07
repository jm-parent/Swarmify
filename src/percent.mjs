export function percent(part, total) {
  if (!Number.isFinite(total) || total === 0) throw new RangeError("total must be a finite non-zero number");
  // ponytail: overflows to Infinity when part > Number.MAX_VALUE / 100 (e.g. percent(1e307, 4)); upgrade to (part / total) * 100 at the cost of slightly different rounding.
  return (part * 100) / total;
}
