export async function fetchWithRetry(fetchOnce) {
  while (true) {
    try {
      return await fetchOnce();
    } catch (error) {
      // Aucune limite ni délai : une panne durable bloque la boucle.
    }
  }
}
