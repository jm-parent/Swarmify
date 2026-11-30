export interface ParsedAction {
  name: string;
  args: Record<string, unknown>;
}

export type ParseReplyResult =
  | { ok: true; reply: string; actions: ParsedAction[] }
  | { ok: false; error: "parse_error" };

const PARSE_ERROR: ParseReplyResult = { ok: false, error: "parse_error" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Renvoie l'index de l'accolade fermante de l'objet ouvert en `start`, ou -1.
function findObjectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function tryParseObject(candidate: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(candidate);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

// Un objet qui parse est consommé en entier, pour ne pas retenir ses sous-objets.
function lastJsonObject(text: string): Record<string, unknown> | null {
  let last: Record<string, unknown> | null = null;
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("{", i);
    if (start === -1) break;
    const end = findObjectEnd(text, start);
    const parsed = end === -1 ? null : tryParseObject(text.slice(start, end + 1));
    if (parsed) {
      last = parsed;
      i = end + 1;
    } else {
      i = start + 1;
    }
  }
  return last;
}

// Ne vérifie que la forme : le nom et les args sont validés par l'exécuteur.
export function parseReply(text: string): ParseReplyResult {
  const obj = lastJsonObject(text);
  if (!obj || typeof obj.reply !== "string" || !Array.isArray(obj.actions)) {
    return PARSE_ERROR;
  }
  const actions: ParsedAction[] = [];
  for (const raw of obj.actions) {
    if (!isRecord(raw) || typeof raw.name !== "string" || !isRecord(raw.args)) {
      return PARSE_ERROR;
    }
    actions.push({ name: raw.name, args: raw.args });
  }
  return { ok: true, reply: obj.reply, actions };
}
