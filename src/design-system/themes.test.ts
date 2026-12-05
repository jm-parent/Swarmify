import { describe, it, expect } from "vitest";
import { THEMES } from "./themes";

const TEXT_TOKENS = ["text", "textMuted", "accentText", "codexText"] as const;
const BACKGROUND_TOKENS = ["bg", "surface"] as const;
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const WCAG_AA_NORMAL_TEXT = 4.5;
const WCAG_NON_TEXT_CONTRAST = 3;

function relativeLuminance(hex: string): number {
  const digits = hex.slice(1);
  const full =
    digits.length === 3
      ? [...digits].map((c) => c + c).join("")
      : digits;
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(full.slice(i, i + 2), 16) / 255,
  );
  const linear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  );
  return (lighter + 0.05) / (darker + 0.05);
}

describe("thèmes du design system", () => {
  it("tous les thèmes déclarent exactement les mêmes clés de palette", () => {
    const [reference, ...others] = THEMES;
    const referenceKeys = Object.keys(reference.palette).sort();

    for (const theme of others) {
      expect(Object.keys(theme.palette).sort(), theme.id).toEqual(referenceKeys);
    }
  });

  describe.each(THEMES.map((theme) => [theme.id, theme] as const))(
    "contraste du thème %s",
    (_id, theme) => {
      for (const text of TEXT_TOKENS) {
        for (const background of BACKGROUND_TOKENS) {
          it(`${text} atteint ${WCAG_AA_NORMAL_TEXT}:1 sur ${background}`, () => {
            const textColor = theme.palette[text];
            const backgroundColor = theme.palette[background];

            expect(textColor).toMatch(HEX_COLOR);
            expect(backgroundColor).toMatch(HEX_COLOR);
            expect(
              contrastRatio(textColor, backgroundColor),
            ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT);
          });
        }
      }

      for (const background of BACKGROUND_TOKENS) {
        it(`role atteint ${WCAG_NON_TEXT_CONTRAST}:1 sur ${background}`, () => {
          const roleColor = theme.palette.role;
          const backgroundColor = theme.palette[background];

          expect(roleColor).toMatch(HEX_COLOR);
          expect(backgroundColor).toMatch(HEX_COLOR);
          expect(
            contrastRatio(roleColor, backgroundColor),
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_CONTRAST);
        });
      }
    },
  );
});
