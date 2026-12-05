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

const FIELDS: ControlSection = {
  id: "fields",
  title: "Champs",
  role: "Saisir un texte court ou une consigne longue : saisie pour un nom, zone de texte pour une description. Une erreur s'affiche sous le champ, en texte.",
  usage: "Le survol colore la bordure, l'état actif ajoute un liseré neutre, le focus clavier trace un contour, le désactivé est estompé et son contour pointillé. L'erreur porte un message écrit, pas la couleur seule.",
};

interface FieldState {
  label: string;
  className?: string;
  disabled?: boolean;
  error?: boolean;
}

const FIELD_STATES: FieldState[] = [
  { label: "repos" },
  { label: "survol", className: "is-hover" },
  { label: "focus", className: "is-focus" },
  { label: "actif", className: "is-active" },
  { label: "désactivé", disabled: true },
  { label: "erreur", className: "is-error", error: true },
];

const FIELD_VARIANTS: Array<{ id: "input" | "textarea"; label: string; placeholder: string; errorText: string }> = [
  {
    id: "input",
    label: "Saisie",
    placeholder: "Nom de l'agent",
    errorText: "Erreur : indiquez un nom pour l'agent.",
  },
  {
    id: "textarea",
    label: "Zone de texte",
    placeholder: "Décrire la tâche",
    errorText: "Erreur : décrivez la tâche avant de lancer l'agent.",
  },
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
      <section className="ds-section" aria-labelledby={`ds-section-${FIELDS.id}`}>
        <h2 id={`ds-section-${FIELDS.id}`} className="ds-section-title">
          {FIELDS.title}
        </h2>
        <p className="ds-description">{FIELDS.role}</p>
        <p className="ds-description">{FIELDS.usage}</p>
        <div className="ds-table-scroll">
          <table className="ds-button-matrix ds-field-matrix">
            <thead>
              <tr>
                <th scope="col">Champ</th>
                {FIELD_STATES.map((state) => (
                  <th key={state.label} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FIELD_VARIANTS.map((variant) => (
                <tr key={variant.id}>
                  <th scope="row">{variant.label}</th>
                  {FIELD_STATES.map((state) => {
                    const errorId = `ds-field-error-${variant.id}`;
                    const control = {
                      className: ["ds-field-control", `ds-field-${variant.id}`, state.className].filter(Boolean).join(" "),
                      "aria-label": `${variant.label}, état ${state.label}`,
                      "aria-invalid": state.error ? true : undefined,
                      "aria-describedby": state.error ? errorId : undefined,
                      disabled: state.disabled,
                      placeholder: variant.placeholder,
                    };
                    return (
                      <td key={state.label}>
                        <div className="ds-field">
                          {variant.id === "input" ? (
                            <input type="text" {...control} />
                          ) : (
                            <textarea rows={2} {...control} />
                          )}
                          {state.error && (
                            <p id={errorId} className="ds-field-error">
                              {variant.errorText}
                            </p>
                          )}
                        </div>
                      </td>
                    );
                  })}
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
