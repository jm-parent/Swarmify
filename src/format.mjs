const SYMBOLS = { EUR: "€", USD: "$", GBP: "£" };

export function formatCurrency(amount, currency) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw new TypeError("amount must be a finite number");
  }
  const symbol = SYMBOLS[currency];
  if (symbol === undefined) {
    throw new RangeError(`unsupported currency: ${currency}`);
  }
  const fixed = amount.toFixed(2);
  return `${symbol}${fixed}`;
}

export function formatPercent(ratio, digits = 1) {
  if (typeof ratio !== "number" || !Number.isFinite(ratio)) {
    throw new TypeError("ratio must be a finite number");
  }
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function truncate(text, maxLength) {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength - 1) + "…";
}
