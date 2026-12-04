import { ptyWrite } from "./ptyBridge";

const SUBMIT_DELAY_MS = 300;
const QUIET_MS = 1500;
const QUIET_POLL_MS = 250;
const QUIET_CAP_MS = 30_000;

// Dernière sortie PTY par session. Heuristique : un TUI qui ne dessine plus depuis QUIET_MS est prêt à lire.
const lastOutput = new Map<string, number>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function markPtyOutput(session: string): void {
  lastOutput.set(session, Date.now());
}

// Écrit le texte, puis Entrée à part : dans un même chunk, le TUI le prend pour un collage et ne soumet pas.
export async function ptySubmit(session: string, text: string): Promise<void> {
  await ptyWrite(session, text);
  await sleep(SUBMIT_DELAY_MS);
  await ptyWrite(session, "\r");
}

// Attend que la session soit calme. `since` (lancement) évite de conclure avant toute sortie.
export async function awaitPtyQuiet(session: string, since = 0): Promise<void> {
  const start = Date.now();
  for (;;) {
    const last = Math.max(lastOutput.get(session) ?? 0, since);
    if (Date.now() - last >= QUIET_MS || Date.now() - start >= QUIET_CAP_MS) return;
    await sleep(QUIET_POLL_MS);
  }
}
