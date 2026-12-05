export type ThemeId = "atelier" | "neon" | "sobre" | "symvibe";

export type Motion = "discret" | "expressif";

// codexText est plus clair que codex et atteint 4,5:1 sur bg et surface (themes.test.ts).
export type PaletteToken =
  | "bg"
  | "surface"
  | "text"
  | "textMuted"
  | "accent"
  | "accentText"
  | "codex"
  | "codexText"
  | "role"
  | "focus"
  | "border"
  | "glow";

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  description: string;
  motion: Motion;
  palette: Record<PaletteToken, string>;
}

export const THEMES: ThemeDefinition[] = [
  {
    id: "atelier",
    label: "Atelier",
    description: "Un atelier sombre et calme, où seuls les agents brillent.",
    motion: "discret",
    palette: {
      bg: "#0E0E09",
      surface: "#151714",
      text: "#F2F2EC",
      textMuted: "#878784",
      accent: "#FA6232",
      accentText: "#FA6232",
      codex: "#5B63E6",
      codexText: "#6B73E9",
      role: "#B48CE0",
      focus: "#FA6232",
      border: "rgba(255, 255, 255, 0.34)",
      glow: "transparent",
    },
  },
  {
    id: "neon",
    label: "Néon",
    description: "Un fond nuit où les états actifs s'allument.",
    motion: "expressif",
    palette: {
      bg: "#07060F",
      surface: "#12101E",
      text: "#F5F3FF",
      textMuted: "#A39FC0",
      accent: "#FF6B2C",
      accentText: "#FF8A4C",
      codex: "#5B63E6",
      codexText: "#6870E8",
      role: "#B48CE0",
      focus: "#5CE1FF",
      border: "rgba(124, 126, 255, 0.65)",
      glow: "rgba(255, 107, 44, 0.55)",
    },
  },
  {
    id: "sobre",
    label: "Sobre clair",
    description: "Une surface claire et neutre, pour les environnements lumineux.",
    motion: "discret",
    palette: {
      bg: "#F6F5F0",
      surface: "#FFFFFF",
      text: "#1C1D19",
      textMuted: "#5C5F57",
      accent: "#E4531F",
      accentText: "#B3400F",
      codex: "#4349C4",
      codexText: "#6065CD",
      role: "#8A4FC4",
      focus: "#2B59D6",
      border: "rgba(28, 29, 25, 0.5)",
      glow: "transparent",
    },
  },
  {
    id: "symvibe",
    label: "Symvibe",
    description: "Un fond chaud et brun, avec des accents orange et des contours doux, inspiré de symvibe.com, avec des effets animés futuristes.",
    motion: "expressif",
    palette: {
      bg: "#14110E",
      surface: "#1F1A16",
      text: "#F1E9DD",
      textMuted: "#9A8D80",
      accent: "#FF6B3D",
      accentText: "#FF8038",
      codex: "#5C79B8",
      codexText: "#8DA3D6",
      role: "#B08BD0",
      focus: "#E8B04B",
      border: "rgba(241, 233, 221, 0.37)",
      glow: "rgba(255, 107, 61, 0.55)",
    },
  },
];

export function themeToCssVars(theme: ThemeDefinition): Record<string, string> {
  return Object.fromEntries(
    Object.entries(theme.palette).map(([token, value]) => [
      `--ds-${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
      value,
    ]),
  );
}
