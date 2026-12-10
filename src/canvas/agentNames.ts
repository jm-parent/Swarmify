export const AGENT_NAMES = [
  "Louise", "Hugo", "Camille", "Lucas", "Jeanne", "Théo", "Manon", "Raphaël",
  "Amira", "Yassine", "Leïla", "Karim", "Nour", "Idris",
  "Noa", "Daniel", "Tamar", "Eitan",
  "Yuki", "Hiro", "Sakura", "Kenji", "Aoi",
  "Mei", "Wei", "Lin", "Jian", "Xiaoyu",
  "Jiwoo", "Haneul", "Minjun",
  "Priya", "Arjun", "Anaya", "Rohan", "Meera", "Vikram",
  "Linh", "Minh", "Thanh",
  "Ngozi", "Tunde", "Kofi", "Ama", "Adaeze",
  "Amani", "Zawadi", "Jabari",
  "Beatriz", "Thiago", "Mateus", "Lúcia",
  "Mateo", "Valentina", "Diego", "Sofía",
  "Giulia", "Marco", "Greta", "Jonas",
  "Freya", "Erik", "Astrid", "Sven",
  "Ivana", "Nikolai", "Milena",
  "Eleni", "Nikos", "Defne", "Emre",
  "Dara", "Yasmin", "Niamh", "Cillian", "Fiona",
  "Kai", "Leilani", "Mariel", "Paolo", "Selam", "Abel",
  "Nok", "Somchai", "Dewi", "Budi", "Robin", "Noor",
];

export function pickAgentName(taken: readonly string[] = []): string {
  const used = new Set(taken);
  const free = AGENT_NAMES.filter((name) => !used.has(name));
  if (free.length > 0) return free[Math.floor(Math.random() * free.length)];

  for (let n = 2; ; n++) {
    const candidates = AGENT_NAMES.map((name) => `${name} ${n}`).filter((title) => !used.has(title));
    if (candidates.length > 0) return candidates[Math.floor(Math.random() * candidates.length)];
  }
}

const MAX_PERSON_ID_LENGTH = 40;

// Miroir de RESERVED_WINDOWS_NAMES (src-tauri/src/reviews.rs) : à garder synchronisé.
const RESERVED_WINDOWS_NAMES = new Set([
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
]);

function slugify(displayName: string): string {
  const slug = displayName
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug === "" ? "agent" : slug;
}

function truncateSlug(slug: string, maxLength: number): string {
  return slug.slice(0, maxLength).replace(/-$/, "");
}

export function makePersonId(displayName: string, takenIds: readonly string[] = []): string {
  const base = truncateSlug(slugify(displayName), MAX_PERSON_ID_LENGTH);
  const taken = new Set(takenIds);
  const isBlocked = (candidate: string) =>
    taken.has(candidate) || RESERVED_WINDOWS_NAMES.has(candidate);

  if (!isBlocked(base)) return base;

  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${truncateSlug(base, MAX_PERSON_ID_LENGTH - suffix.length)}${suffix}`;
    if (!isBlocked(candidate)) return candidate;
  }
}
