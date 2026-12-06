export function add(a, b) {
  return a + b;
}

export function average(values) {
  const total = values.reduce((sum, value) => sum + value, 0);
  return total / values.length;
}
