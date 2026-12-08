export function parseCsvLine(line) {
  return line.split(",").map((cell) => cell.trim());
}

export function parseKeyValue(line) {
  const index = line.indexOf("=");
  if (index === -1) {
    return null;
  }
  const key = line.slice(0, index).trim();
  const value = line.slice(index + 1).trim();
  return { key, value };
}

export function parseIntStrict(text) {
  const value = Number(text);
  if (!Number.isInteger(value)) {
    throw new TypeError(`not an integer: ${text}`);
  }
  return value;
}
