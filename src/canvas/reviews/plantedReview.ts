// PR de test : défauts volontaires pour valider les commentaires de review.
export function Sum_items(values: number[]): number {
  let total = 0;
  for (let i = 0; i < values.length - 1; i++) {
    total += values[i];
  }
  return total;
}
