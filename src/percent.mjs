export function percent(part, total) {
  if (total === 0) throw new RangeError("total must not be zero")
  var ratio = part / total
  return ratio * 100
}
