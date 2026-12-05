import { THEMES, type ThemeId } from "./themes";

interface ControlSection {
  id: string;
  title: string;
  role: string;
  usage: string;
}

const BUTTONS: ControlSection = {
  id: "buttons",
  title: "Boutons",
  role: "Déclencher une action : primaire pour l'action principale, fantôme pour l'action secondaire, pilule pour un filtre, icône pour une action compacte.",
  usage: "Chaque état se lit sans la couleur seule : le survol soulève le bouton, l'état actif l'enfonce, le focus clavier trace un contour, le désactivé est estompé et son contour pointillé.",
};

interface ButtonState {
  label: string;
  className?: string;
  disabled?: boolean;
}

const BUTTON_STATES: ButtonState[] = [
  { label: "repos" },
  { label: "survol", className: "is-hover" },
  { label: "focus", className: "is-focus" },
  { label: "actif", className: "is-active" },
  { label: "désactivé", disabled: true },
];

const BUTTON_VARIANTS: Array<{ id: "primary" | "ghost" | "pill" | "icon"; label: string; text?: string }> = [
  { id: "primary", label: "Primaire", text: "Lancer l'agent" },
  { id: "ghost", label: "Fantôme", text: "Annuler" },
  { id: "pill", label: "Pilule", text: "Tous" },
  { id: "icon", label: "Icône" },
];

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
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
    <>
      <section className="ds-section" aria-labelledby={`ds-section-${BUTTONS.id}`}>
        <h2 id={`ds-section-${BUTTONS.id}`} className="ds-section-title">
          {BUTTONS.title}
        </h2>
        <p className="ds-description">{BUTTONS.role}</p>
        <p className="ds-description">{BUTTONS.usage}</p>
        <div className="ds-table-scroll">
          <table className="ds-button-matrix">
            <thead>
              <tr>
                <th scope="col">Variante</th>
                {BUTTON_STATES.map((state) => (
                  <th key={state.label} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {BUTTON_VARIANTS.map((variant) => (
                <tr key={variant.id}>
                  <th scope="row">{variant.label}</th>
                  {BUTTON_STATES.map((state) => (
                    <td key={state.label}>
                      <button
                        type="button"
                        className={["ds-btn", `ds-btn-${variant.id}`, state.className].filter(Boolean).join(" ")}
                        disabled={state.disabled}
                        aria-label={variant.text ? undefined : "Ajouter un agent"}
                      >
                        {variant.text ?? <PlusIcon />}
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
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
    </>
  );
}
