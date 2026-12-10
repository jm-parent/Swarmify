// CSI (couleurs, curseur), OSC (titre de fenêtre, terminé par BEL ou ESC \), puis ESC à deux caractères.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}
