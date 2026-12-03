import type { Finding, Level, ReportContent, Severity } from "../types";

const SEVERITIES: readonly Severity[] = ["critique", "majeur", "mineur", "suggestion"];
// `##` seul compte comme titre de niveau (vide), donc mal formé.
const LEVEL_HEADING = /^##(?:\s+(.*))?$/;
const LOCATED_BULLET = /^`([^`]+)`\s+—\s+(.*)$/;

function isSeverity(name: string): name is Severity {
  return (SEVERITIES as readonly string[]).includes(name);
}

export function parseRapport(text: string): ReportContent {
  if (text.trim() === "") return { kind: "malformed", raw: text };

  let title: string | undefined;
  const findingsBySeverity = new Map<Severity, Finding[]>();
  let section: { severity: Severity; findings: Finding[] } | undefined;
  let previous: Finding | undefined;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line === "") continue;

    const heading = LEVEL_HEADING.exec(line);
    if (heading) {
      const name = (heading[1] ?? "").trim().toLowerCase();
      if (!isSeverity(name)) return { kind: "malformed", raw: text };
      const findings = findingsBySeverity.get(name) ?? [];
      findingsBySeverity.set(name, findings);
      section = { severity: name, findings };
      previous = undefined;
      continue;
    }

    if (line.startsWith("# ")) {
      if (title !== undefined) return { kind: "malformed", raw: text };
      title = line.slice(2).trim();
      continue;
    }

    if (line.startsWith("- ")) {
      if (!section) return { kind: "malformed", raw: text };
      const rest = line.slice(2).trim();
      const located = LOCATED_BULLET.exec(rest);
      previous = located
        ? { severity: section.severity, location: located[1], text: located[2] }
        : { severity: section.severity, text: rest };
      section.findings.push(previous);
      continue;
    }

    if (!previous) return { kind: "malformed", raw: text };
    previous.text += ` ${line}`;
  }

  const levels: Level[] = SEVERITIES.flatMap((severity) => {
    const findings = findingsBySeverity.get(severity) ?? [];
    return findings.length > 0 ? [{ severity, findings }] : [];
  });
  return title === undefined ? { kind: "ok", levels } : { kind: "ok", title, levels };
}
