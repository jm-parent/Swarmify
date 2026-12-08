export function mean(values) {
  if (values.length === 0) {
    throw new RangeError("values must not be empty");
  }
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
  }
  return sum / values.length;
}

export function median(values) {
  if (values.length === 0) {
    throw new RangeError("values must not be empty");
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

export function variance(values) {
  const avg = mean(values);
  let total = 0;
  for (const value of values) {
    total += (value - avg) ** 2;
  }
  return total / values.length;
}

export function clamp(value, min, max) {
  if (min > max) {
    throw new RangeError("min must be less than or equal to max");
  }
  return Math.min(Math.max(value, min), max);
}
