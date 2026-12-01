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
  const pool = free.length > 0 ? free : AGENT_NAMES;
  return pool[Math.floor(Math.random() * pool.length)];
}
