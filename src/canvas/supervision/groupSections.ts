export interface GroupedEntry {
  groupId: string | null;
  groupTitle: string | null;
}

export interface GroupSection<T extends GroupedEntry> {
  key: string;
  title: string;
  entries: T[];
}

// Les sections suivent l'ordre de la première entrée de chaque groupe (donc le plus urgent d'abord) ; « Sans groupe » vient en dernier.
export function sectionsOf<T extends GroupedEntry>(entries: T[]): GroupSection<T>[] {
  const sections = new Map<string, GroupSection<T>>();
  for (const entry of entries) {
    const key = entry.groupId ?? "";
    let section = sections.get(key);
    if (!section) {
      section = { key, title: key === "" ? "Sans groupe" : entry.groupTitle || "Groupe sans nom", entries: [] };
      sections.set(key, section);
    }
    section.entries.push(entry);
  }
  return [...sections.values()].sort((a, b) => Number(a.key === "") - Number(b.key === ""));
}
