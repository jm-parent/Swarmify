export function percent(part, total) {
  if (!Number.isFinite(total) || total === 0) throw new RangeError("total must be a finite non-zero number")
  return (part * 100) / total
}
