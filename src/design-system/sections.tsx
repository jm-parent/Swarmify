import { THEMES, type ThemeId } from "./themes";

interface ControlSection {
  id: string;
  title: string;
  role: string;
  usage: string;
}

const ANIMATIONS: ControlSection = {
  id: "animations",
  title: "Animations",
  role: "Rythme de mouvement propre à chaque thème : discret dans Atelier et Sobre clair, expressif dans Néon.",
  usage: "Signaler un agent en cours ou un état actif. Les boucles s'arrêtent si la réduction des animations est activée.",
};

export function ControlSections({ themeId }: { themeId: ThemeId }) {
  const expressive = THEMES.find((theme) => theme.id === themeId)?.motion === "expressif";

  return (
    <section className="ds-section" aria-labelledby={`ds-section-${ANIMATIONS.id}`}>
      <h2 id={`ds-section-${ANIMATIONS.id}`} className="ds-section-title">
        {ANIMATIONS.title}
      </h2>
      <p className="ds-description">{ANIMATIONS.role}</p>
      <p className="ds-description">{ANIMATIONS.usage}</p>
      <div className="ds-section-body">
        {expressive ? (
          // Clés distinctes : React ne recycle pas le nœud Néon pour le rythme discret, il le démonte.
          <span key="expressif" className="ds-demo-pill ds-neon-halo ds-anim-pulse">
            Agent actif · rythme expressif
          </span>
        ) : (
          <span key="discret" className="ds-demo-pill ds-anim-demo">
            <span className="ds-anim-dot" aria-hidden="true" />
            Agent en cours · rythme discret
          </span>
        )}
      </div>
    </section>
  );
}
