import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { LaunchSpec } from "./launch";

interface OutputPayload {
  id: string;
  data: string;
}

interface ExitPayload {
  id: string;
  code: number | null;
}

const sessionByCard = new Map<string, string>();

// La session est `${cardId}#${n}` : l'identifiant de carte précède le dernier '#'.
function cardIdOf(session: string): string {
  const hash = session.lastIndexOf("#");
  return hash === -1 ? session : session.slice(0, hash);
}

export function sessionForCard(cardId: string): string | undefined {
  return sessionByCard.get(cardId);
}

export function ptySpawn(
  id: string,
  spec: LaunchSpec,
  cwd: string,
  cols: number,
  rows: number,
  env: Record<string, string> = {},
  logPath?: string,
) {
  sessionByCard.set(cardIdOf(id), id);
  // La clé logPath n'part que si elle est définie : sans journal, l'appel reste celui d'avant.
  const args = { id, file: spec.file, args: spec.args, cwd, cols, rows, env, ...(logPath ? { logPath } : {}) };
  return invoke<void>("pty_spawn", args);
}

export function ptyWrite(id: string, data: string) {
  return invoke<void>("pty_write", { id, data });
}

export function ptyResize(id: string, cols: number, rows: number) {
  return invoke<void>("pty_resize", { id, cols, rows });
}

// Retire la session de sa carte, seulement si elle y est encore : une session remplacée n'efface pas la courante.
function forgetSession(session: string) {
  for (const [cardId, current] of sessionByCard) {
    if (current === session) sessionByCard.delete(cardId);
  }
}

export function ptyKill(id: string) {
  forgetSession(id);
  return invoke<void>("pty_kill", { id });
}

// Les sorties arrivent encodées en base64 ; on les décode en octets pour xterm.
export function onPtyOutput(id: string, cb: (bytes: Uint8Array) => void): Promise<UnlistenFn> {
  return listen<OutputPayload>("pty-output", (event) => {
    if (event.payload.id !== id) return;
    const binary = atob(event.payload.data);
    cb(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  });
}

export function onPtyExit(id: string, cb: (code: number | null) => void): Promise<UnlistenFn> {
  return listen<ExitPayload>("pty-exit", (event) => {
    if (event.payload.id !== id) return;
    forgetSession(id);
    cb(event.payload.code);
  });
}
