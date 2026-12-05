import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { THEMES } from "./themes";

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

// Le thème vit sur la racine .ds-page (attribut data-theme) : on l'observe pour choisir le rythme affiché.
function usePageTheme(anchor: RefObject<HTMLElement | null>): string | undefined {
  const [pageTheme, setPageTheme] = useState<string>();
  useLayoutEffect(() => {
    const page = anchor.current?.closest<HTMLElement>(".ds-page");
    if (!page) return;
    const sync = () => setPageTheme(page.dataset.theme);
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(page, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [anchor]);
  return pageTheme;
}

export function ControlSections() {
  const ref = useRef<HTMLElement>(null);
  const pageTheme = usePageTheme(ref);
  const expressive = THEMES.find((theme) => theme.id === pageTheme)?.motion === "expressif";

  return (
    <section ref={ref} className="ds-section" aria-labelledby={`ds-section-${ANIMATIONS.id}`}>
      <h2 id={`ds-section-${ANIMATIONS.id}`} className="ds-section-title">
        {ANIMATIONS.title}
      </h2>
      <p className="ds-description">{ANIMATIONS.role}</p>
      <p className="ds-description">{ANIMATIONS.usage}</p>
      <div className="ds-section-body">
        {expressive ? (
          <span className="ds-demo-pill ds-neon-halo ds-anim-pulse">Agent actif · rythme expressif</span>
        ) : (
          <span className="ds-demo-pill">
            <span className="ds-anim-dot" aria-hidden="true" />
            Agent en cours · rythme discret
          </span>
        )}
      </div>
    </section>
  );
}
