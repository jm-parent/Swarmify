// Attend des nombres : les chaînes et null sont convertis implicitement. Les négatifs donnent un pourcentage négatif.
export function percent(part, total) {
  if (total === 0) throw new RangeError("total must be non-zero");
  const ratio = part / total;
  return ratio * 100;
}
