import { useEffect, useState } from "react";
import "./designSystem.css";
import { ControlSections } from "./sections";
import { SwarmifyElements } from "./swarmifyElements";
import { THEMES, themeToCssVars, type ThemeId } from "./themes";

export function DesignSystemPage({ onClose }: { onClose: () => void }) {
  // Non persisté : la page s'ouvre toujours sur Atelier.
  const [themeId, setThemeId] = useState<ThemeId>("atelier");
  const theme = THEMES.find((candidate) => candidate.id === themeId) ?? THEMES[0];

  useEffect(() => {
    // Phase de capture : Escape ferme seulement la page, sans atteindre le Board (qui vide la sélection).
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    <div className="ds-page" data-theme={themeId} data-motion={theme.motion} style={themeToCssVars(theme)}>
      <header className="ds-page-header">
        <h1 className="ds-title">Design system</h1>
        <p className="ds-description">{theme.description}</p>
      </header>
      <div className="ds-theme-switch" role="group" aria-label="Thème">
        {THEMES.map((candidate) => (
          <button
            key={candidate.id}
            type="button"
            className="ds-theme-option"
            aria-pressed={candidate.id === themeId}
            onClick={() => setThemeId(candidate.id)}
          >
            {candidate.label}
          </button>
        ))}
      </div>
      <ControlSections themeId={themeId} />
      <SwarmifyElements themeId={themeId} />
    </div>
  );
}
