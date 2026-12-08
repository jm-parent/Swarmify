export function percent(part, total) {
  if (total === 0) throw new RangeError('percent: total must not be zero')
  return (part * 100) / total
}
