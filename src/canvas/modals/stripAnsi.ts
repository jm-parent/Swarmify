// Retire les CSI (couleurs, curseur), les OSC (titre, terminés par BEL ou ESC \), puis tout ESC suivi
// d'intermédiaires 0x20–0x2F et d'un final 0x30–0x7E (ESC 7, ESC 8, ESC =, ESC ( B...).
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[ -/]*[0-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}
