export function createMemo(compute) {
  const store = new Map();
  return function memoized(key) {
    if (store.has(key)) {
      return store.get(key);
    }
    const value = compute(key);
    store.set(key, value);
    return value;
  };
}

export function createCounter() {
  let count = 0;
  return {
    increment() {
      count += 1;
      return count;
    },
    reset() {
      count = 0;
    },
    get value() {
      return count;
    },
  };
}
