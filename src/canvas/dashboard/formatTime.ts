export function formatDuree(durationMs: number | null): string {
  return durationMs === null ? "—" : `${Math.round(durationMs / 1000)} s`;
}

export function formatHeure(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

export function formatDateHeure(timestamp: number): string {
  return new Date(timestamp).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
