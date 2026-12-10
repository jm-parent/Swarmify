import { ptyWrite } from "./ptyBridge";

const SUBMIT_DELAY_MS = 300;
const CONFIRM_MS = 3_000;
const CONFIRM_ATTEMPTS = 4;
const CONFIRM_POLL_MS = 250;
const ECHO_GRACE_MS = 1_000;
const QUIET_MS = 1500;
const QUIET_POLL_MS = 250;
const QUIET_CAP_MS = 30_000;
const READY_CAP_MS = 60_000;

// Dernière sortie PTY par session. Heuristique : un TUI qui ne dessine plus depuis QUIET_MS est prêt à lire.
const lastOutput = new Map<string, number>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function markPtyOutput(session: string): void {
  lastOutput.set(session, Date.now());
}

// Attend que `ready()` soit vrai, au plus READY_CAP_MS. Au-delà, on tente quand même.
export async function awaitPtyReady(ready: () => boolean): Promise<void> {
  await holds(ready, READY_CAP_MS);
}

// Une saisie tapée pendant un écran de chargement est perdue : on n'envoie qu'une fois prêt, et on retape une fois si non prise.
export async function submitWhenReady(
  session: string,
  text: string,
  taken: (since: number) => boolean,
  ready: () => boolean,
): Promise<void> {
  await awaitPtyReady(ready);
  try {
    await ptySubmitConfirmed(session, text, taken);
  } catch {
    await awaitPtyReady(ready);
    await ptySubmitConfirmed(session, text, taken);
  }
}

// Écrit le texte, puis Entrée à part : dans un même chunk, le TUI le prend pour un collage et ne soumet pas.
export async function ptySubmit(session: string, text: string): Promise<void> {
  await ptyWrite(session, text);
  await sleep(SUBMIT_DELAY_MS);
  await ptyWrite(session, "\r");
}

// Entrée renvoyée tant que `taken(since)` reste faux : un TUI occupé peut ignorer une Entrée isolée.
// La sortie PTY qui se prolonge après l'Entrée compte aussi : un TUI qui travaille redessine en continu,
// alors que le simple écho de la frappe ne dure que quelques centaines de millisecondes.
export async function ptySubmitConfirmed(session: string, text: string, taken: (since: number) => boolean): Promise<void> {
  await ptyWrite(session, text);
  await sleep(SUBMIT_DELAY_MS);
  for (let attempt = 1; attempt <= CONFIRM_ATTEMPTS; attempt++) {
    const sentAt = Date.now();
    await ptyWrite(session, "\r");
    const confirmed = () => taken(sentAt) || (lastOutput.get(session) ?? 0) >= sentAt + ECHO_GRACE_MS;
    if (await holds(confirmed, CONFIRM_MS)) return;
  }
  throw new Error("message non pris en compte par la session.");
}

async function holds(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (check()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(CONFIRM_POLL_MS);
  }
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
