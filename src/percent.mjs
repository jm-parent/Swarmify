export function percent(part, total) {
  if (total === 0) {
    throw new RangeError("total ne peut pas être nul");
  }
  return part * 100 / total;
}
