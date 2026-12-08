const SYMBOLS = { EUR: "€", USD: "$", GBP: "£" };

export function formatCurrency(amount, currency) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw new TypeError("amount must be a finite number");
  }
  if (!Object.hasOwn(SYMBOLS, currency)) {
    throw new RangeError(`unsupported currency: ${currency}`);
  }
  if (Math.abs(amount) >= 1e21) {
    throw new RangeError("amount is too large to format");
  }
  const fixed = Math.abs(amount).toFixed(2);
  const sign = amount < 0 && fixed !== "0.00" ? "-" : "";
  return `${sign}${SYMBOLS[currency]}${fixed}`;
}

export function formatPercent(ratio, digits = 1) {
  if (typeof ratio !== "number" || !Number.isFinite(ratio)) {
    throw new TypeError("ratio must be a finite number");
  }
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function truncate(text, maxLength) {
  if (maxLength <= 0) {
    throw new RangeError("maxLength must be positive");
  }
  const chars = [...text];
  if (chars.length <= maxLength) {
    return text;
  }
  return chars.slice(0, maxLength - 1).join("") + "…";
}
