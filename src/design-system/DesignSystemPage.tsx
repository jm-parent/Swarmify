import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./designSystem.css";
import { ControlSections } from "./sections";
import { SwarmifyElements } from "./swarmifyElements";
import { THEMES, themeToCssVars, type ThemeId } from "./themes";
import { runSymvibeMotion } from "./symvibeMotion";

export function DesignSystemPage({ onClose }: { onClose: () => void }) {
  // Non persisté : la page s'ouvre toujours sur Atelier.
  const [themeId, setThemeId] = useState<ThemeId>("atelier");
  const theme = THEMES.find((candidate) => candidate.id === themeId) ?? THEMES[0];
  const pageRef = useRef<HTMLDivElement>(null);

  // Layout : les animations Symvibe démarrent avant la première peinture du thème.
  useLayoutEffect(() => {
    if (themeId !== "symvibe" || !pageRef.current) return;
    return runSymvibeMotion(pageRef.current);
  }, [themeId]);

  useEffect(() => {
    // Phase de capture : Escape ferme seulement la page, sans atteindre le Board (qui vide la sélection).
    // Escape pressé dans un dialogue le ferme lui-même (sections.tsx), et dans un déclencheur d'infobulle il masque l'infobulle : la page les laisse passer.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.target instanceof Element && e.target.closest('[role="dialog"], .ds-tooltip-trigger')) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    <div ref={pageRef} className="ds-page" data-theme={themeId} data-motion={theme.motion} style={themeToCssVars(theme)}>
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
