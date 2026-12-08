export function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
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
  if (!/^[+-]?\d+$/.test(text) || !Number.isSafeInteger(value)) {
    throw new TypeError(`not an integer: ${text}`);
  }
  // Adding 0 turns -0 into 0 so "-0" never leaks as a negative zero.
  return value + 0;
}
