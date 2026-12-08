import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { THEMES, type ThemeId } from "./themes";

export type StateName = "repos" | "survol" | "focus" | "actif" | "désactivé" | "erreur";

export interface ControlSection {
  id: string;
  title: string;
  role: string;
  usage: string;
  states: StateName[];
  themeNote?: Partial<Record<ThemeId, string>>;
}

const BUTTONS: ControlSection = {
  id: "buttons",
  title: "Boutons",
  role: "Déclencher une action : primaire pour l'action principale, fantôme pour l'action secondaire, pilule pour un filtre, icône pour une action compacte.",
  usage: "Chaque état se lit sans la couleur seule : le survol soulève le bouton, l'état actif l'enfonce, le focus clavier trace un contour, le désactivé est estompé et son contour pointillé.",
  states: ["repos", "survol", "focus", "actif", "désactivé"],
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
  states: ["repos", "survol", "focus", "actif", "désactivé", "erreur"],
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

const SELECTION: ControlSection = {
  id: "selection",
  title: "Sélection",
  role: "Choisir une ou plusieurs options : bascule pour un réglage on/off, case à cocher pour un choix multiple, groupe radio pour un choix unique, liste déroulante pour une liste longue, menu pour des actions, onglets pour changer de vue.",
  usage: "La bascule se lit à la position de son curseur, la case et le bouton radio à leur coche ou leur point, pas à la couleur seule. L'état actif enfonce le contrôle ; pour les onglets et les boutons radio, il marque aussi la sélection.",
  states: ["repos", "survol", "focus", "actif", "désactivé"],
};

interface SelectionState {
  label: string;
  className?: string;
  disabled?: boolean;
  selected?: boolean;
}

const SELECTION_STATES: SelectionState[] = [
  { label: "repos" },
  { label: "survol", className: "is-hover" },
  { label: "focus", className: "is-focus" },
  { label: "actif", className: "is-active", selected: true },
  { label: "désactivé", disabled: true },
];

type SelectionFamily = "switch" | "switch-on" | "check" | "check-on" | "radio" | "select" | "menu" | "tabs";

const SELECTION_ROWS: Array<{ id: SelectionFamily; label: string }> = [
  { id: "switch", label: "Bascule" },
  { id: "switch-on", label: "Bascule activée" },
  { id: "check", label: "Case à cocher" },
  { id: "check-on", label: "Case cochée" },
  { id: "radio", label: "Groupe radio" },
  { id: "select", label: "Liste déroulante" },
  { id: "menu", label: "Menu" },
  { id: "tabs", label: "Onglets" },
];

// Dans les démos radio et onglets, seul le deuxième élément porte l'état testé ; le premier sert de sélection par défaut.
function SelectionControl({ row, state }: { row: (typeof SELECTION_ROWS)[number]; state: SelectionState }) {
  const label = `${row.label}, état ${state.label}`;
  const className = (...names: Array<string | undefined>) => names.filter(Boolean).join(" ");

  switch (row.id) {
    case "switch":
    case "switch-on":
      return (
        <button
          type="button"
          role="switch"
          aria-checked={row.id === "switch-on"}
          aria-label={label}
          className={className("ds-switch", state.className)}
          disabled={state.disabled}
        >
          <span className="ds-switch-thumb" aria-hidden="true" />
        </button>
      );
    case "check":
    case "check-on":
      return (
        <label className="ds-choice">
          <input
            type="checkbox"
            className={className("ds-check", state.className)}
            defaultChecked={row.id === "check-on"}
            disabled={state.disabled}
            aria-label={`Notifier, état ${state.label}`}
          />
          <span>Notifier</span>
        </label>
      );
    case "radio":
      return (
        <div role="radiogroup" aria-label={label} className="ds-radio-group">
          {["Rapide", "Détaillé"].map((option, index) => {
            const tested = index === 1;
            return (
              <label key={option} className="ds-choice">
                <input
                  type="radio"
                  name={`ds-radio-${state.label}`}
                  className={className("ds-radio", tested ? state.className : undefined)}
                  defaultChecked={tested ? state.selected === true : state.selected !== true}
                  disabled={tested && state.disabled}
                />
                <span>{option}</span>
              </label>
            );
          })}
        </div>
      );
    case "select":
      return (
        <select
          aria-label={label}
          className={className("ds-select", state.className)}
          disabled={state.disabled}
          defaultValue="tous"
        >
          <option value="tous">Tous les agents</option>
          <option value="actifs">Agents actifs</option>
        </select>
      );
    case "menu":
      return (
        <div role="menu" aria-label={label} className="ds-menu">
          <button
            type="button"
            role="menuitem"
            className={className("ds-menu-item", state.className)}
            disabled={state.disabled}
          >
            Renommer
          </button>
          <button type="button" role="menuitem" className="ds-menu-item">
            Dupliquer
          </button>
        </div>
      );
    case "tabs":
      return (
        <div role="tablist" aria-label={label} className="ds-tabs">
          <button type="button" role="tab" aria-selected={!state.selected} className="ds-tab">
            Agents
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={state.selected === true}
            className={className("ds-tab", state.className)}
            disabled={state.disabled}
          >
            Journal
          </button>
        </div>
      );
  }
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const BADGES: ControlSection = {
  id: "badges",
  title: "Badges et chips",
  role: "Filtrer la liste d'agents avec des chips cliquables ; signaler le statut d'un agent avec un badge.",
  usage: "Le survol colore le chip, l'état actif le remplit, le focus clavier trace un contour, le désactivé est estompé. Chaque statut d'agent porte un texte et un repère, jamais la couleur seule.",
  states: ["repos", "survol", "focus", "actif", "désactivé"],
};

interface ChipState {
  label: string;
  className?: string;
  disabled?: boolean;
  selected?: boolean;
}

const CHIP_STATES: ChipState[] = [
  { label: "repos" },
  { label: "survol", className: "is-hover" },
  { label: "focus", className: "is-focus" },
  { label: "actif", className: "is-active", selected: true },
  { label: "désactivé", disabled: true },
];

const AGENT_STATUSES: Array<{ id: "running" | "done" | "error"; label: string; marker: string }> = [
  { id: "running", label: "En cours", marker: "●" },
  { id: "done", label: "Terminé", marker: "✓" },
  { id: "error", label: "Erreur", marker: "!" },
];

const CARDS: ControlSection = {
  id: "cards",
  title: "Cartes",
  role: "Présenter un élément qu'on peut choisir : une carte agent ou un module se survole, se sélectionne au clavier et se désactive quand elle n'est pas disponible.",
  usage: "Le survol soulève la carte et colore sa bordure, l'état actif l'enfonce et marque sa bordure, le focus clavier trace un contour, le désactivé est estompé et son contour pointillé.",
  states: ["repos", "survol", "focus", "actif", "désactivé"],
};

interface CardState {
  label: string;
  className?: string;
  disabled?: boolean;
}

const CARD_STATES: CardState[] = [
  { label: "repos" },
  { label: "survol", className: "is-hover" },
  { label: "focus", className: "is-focus" },
  { label: "actif", className: "is-active" },
  { label: "désactivé", disabled: true },
];

const OVERLAYS: ControlSection = {
  id: "overlays",
  title: "Dialogues et popovers",
  role: "Afficher une décision ou une aide contextuelle au-dessus de la page : le dialogue demande une confirmation, le popover donne une précision attachée à son déclencheur.",
  usage: "Le déclencheur porte aria-expanded. Ouvert, le panneau apparaît à côté du contrôle ; le focus clavier trace un contour sur le panneau. Les démos restent dans la page, qui reste utilisable.",
  states: ["repos", "survol", "focus", "actif", "désactivé"],
};

interface OverlayState {
  id: "closed" | "hover" | "focus" | "open" | "disabled";
  label: string;
}

const OVERLAY_STATES: OverlayState[] = [
  { id: "closed", label: "repos" },
  { id: "hover", label: "survol" },
  { id: "focus", label: "focus" },
  { id: "open", label: "actif" },
  { id: "disabled", label: "désactivé" },
];

const OVERLAY_KINDS: Array<{ id: "dialog" | "popover"; label: string; trigger: string }> = [
  { id: "dialog", label: "Dialogue", trigger: "Supprimer" },
  { id: "popover", label: "Popover", trigger: "Trier" },
];

// Garde le focus clavier à l'intérieur du dialogue : Tab boucle du dernier bouton au premier, et inversement.
function trapTab(e: ReactKeyboardEvent<HTMLElement>) {
  const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("button"));
  const first = buttons[0];
  const last = buttons[buttons.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === e.currentTarget)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

// Échap sur le déclencheur masque l'infobulle (WCAG 1.4.13) ; le survol ou le focus suivant la rétablit.
function TooltipDemo({ tooltipId, stateId, label }: { tooltipId: string; stateId: string; label: string }) {
  const [dismissed, setDismissed] = useState(false);
  const className = ["ds-tooltip", stateId === "visible" && "is-visible", dismissed && "is-dismissed"]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="ds-tooltip-demo" data-state={label}>
      <button
        type="button"
        className={[
          "ds-btn ds-btn-ghost ds-tooltip-trigger",
          stateId === "hover" && "is-hover",
          stateId === "focus" && "is-focus",
        ]
          .filter(Boolean)
          .join(" ")}
        aria-describedby={tooltipId}
        disabled={stateId === "disabled"}
        onKeyDown={(e) => {
          if (e.key === "Escape") setDismissed(true);
        }}
        onBlur={() => setDismissed(false)}
        onPointerEnter={() => setDismissed(false)}
      >
        Exporter
      </button>
      <span id={tooltipId} role="tooltip" className={className}>
        Exporter le journal de l'agent
      </span>
    </div>
  );
}

function OverlayPanel({
  kind,
  id,
  focused,
  onClose,
}: {
  kind: (typeof OVERLAY_KINDS)[number]["id"];
  id: string;
  focused: boolean;
  onClose?: () => void;
}) {
  const className = focused ? "is-focus" : undefined;
  const dialogRef = useRef<HTMLDivElement>(null);
  // Le dialogue vivant prend le focus à l'ouverture : Escape le ferme sans fermer la page.
  // Le focus revient au déclencheur à la fermeture.
  useEffect(() => {
    if (kind !== "dialog" || !onClose) return;
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => previous?.focus();
  }, []);
  if (kind === "popover") {
    return (
      <div id={id} className={["ds-popover", className].filter(Boolean).join(" ")}>
        <p>Trier par date de lancement.</p>
      </div>
    );
  }
  const titleId = `${id}-title`;
  return (
    <div
      id={id}
      ref={dialogRef}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={["ds-dialog", className].filter(Boolean).join(" ")}
      onKeyDown={
        onClose
          ? (e) => {
              if (e.key === "Tab") {
                trapTab(e);
                return;
              }
              if (e.key !== "Escape") return;
              e.stopPropagation();
              onClose();
            }
          : undefined
      }
    >
      <h3 id={titleId} className="ds-dialog-title">
        Supprimer l'agent ?
      </h3>
      <p className="ds-dialog-body">Le journal de l'agent sera effacé.</p>
      <div className="ds-dialog-actions">
        <button type="button" className="ds-btn ds-btn-ghost" onClick={onClose}>
          Annuler
        </button>
        <button type="button" className="ds-btn ds-btn-danger" onClick={onClose}>
          Supprimer
        </button>
      </div>
    </div>
  );
}

const TOOLTIPS: ControlSection = {
  id: "tooltips",
  title: "Tooltips",
  role: "Préciser le rôle d'un contrôle sans quitter la page : l'infobulle apparaît au survol de son déclencheur ou à son focus clavier.",
  usage: "Le déclencheur porte aria-describedby vers l'infobulle, qui a le rôle tooltip et un texte lisible. Masquée, elle garde sa place sans s'afficher ; visible, elle se place sous le déclencheur.",
  states: ["repos", "survol", "focus", "actif", "désactivé"],
  themeNote: {
    atelier: "Sans halo : l'infobulle n'a pas de lueur.",
    neon: "Halo lumineux autour de l'infobulle, propre à Néon.",
    symvibe: "Halo lumineux autour de l'infobulle, comme dans Néon.",
    sobre: "Sans halo dans Sobre clair : l'infobulle n'a pas de lueur.",
  },
};

const TOOLTIP_STATES: Array<{ id: "rest" | "hover" | "focus" | "visible" | "disabled"; label: string }> = [
  { id: "rest", label: "repos" },
  { id: "hover", label: "survol" },
  { id: "focus", label: "focus" },
  { id: "visible", label: "actif" },
  { id: "disabled", label: "désactivé" },
];

export const TOASTS: ControlSection = {
  id: "toasts",
  title: "Toasts",
  role: "Signaler le résultat d'une action sans interrompre la tâche : une information, un succès ou une erreur, annoncés aux lecteurs d'écran.",
  usage: "Chaque toast écrit son statut et porte un repère : la couleur seule ne le distingue pas. Une erreur est annoncée avec role alert, les autres avec role status.",
  states: ["focus", "désactivé", "erreur"],
  themeNote: {
    atelier: "Sans halo : le toast n'a pas de lueur.",
    neon: "Halo lumineux autour du toast, propre à Néon.",
    symvibe: "Halo lumineux autour du toast, comme dans Néon.",
    sobre: "Sans halo dans Sobre clair : le toast n'a pas de lueur.",
  },
};

const TOAST_KINDS = {
  info: { label: "Info", marker: "i", message: "Agent relancé sur la branche principale.", role: "status" },
  success: { label: "Succès", marker: "✓", message: "Revue terminée sans erreur.", role: "status" },
  error: { label: "Erreur", marker: "!", message: "Lancement impossible : quota atteint.", role: "alert" },
} as const;

function ToastDemo({ kind, focus, disabled }: { kind: keyof typeof TOAST_KINDS; focus?: boolean; disabled?: boolean }) {
  const toast = TOAST_KINDS[kind];
  return (
    <div role={toast.role} className={`ds-toast ds-toast-${kind}`}>
      <span className="ds-toast-marker" aria-hidden="true">
        {toast.marker}
      </span>
      <span className="ds-toast-label">{toast.label}</span>
      <span className="ds-toast-message">{toast.message}</span>
      <button
        type="button"
        className={["ds-btn ds-btn-ghost", focus && "is-focus"].filter(Boolean).join(" ")}
        disabled={disabled}
        aria-label={`Fermer le toast ${toast.label.toLowerCase()}`}
      >
        Fermer
      </button>
    </div>
  );
}

const TOAST_STATES: Array<{ label: string; kind: keyof typeof TOAST_KINDS; focus?: boolean; disabled?: boolean }> = [
  { label: "focus", kind: "info", focus: true },
  { label: "désactivé", kind: "info", disabled: true },
  { label: "erreur", kind: "error" },
];


export const ANIMATIONS: ControlSection = {
  id: "animations",
  title: "Animations",
  role: "Rythme de mouvement propre à chaque thème : discret dans Atelier et Sobre clair, expressif dans Néon et Symvibe.",
  usage: "Signaler un agent en cours ou un état actif. Les boucles s'arrêtent si la réduction des animations est activée.",
  states: ["repos", "actif"],
  themeNote: {
    atelier: "Pas de halo ni de boucle : seules des transitions au survol de la démo.",
    neon: "Halo et pulsation en boucle, propres à Néon et Symvibe : Atelier et Sobre clair n'ont ni halo ni boucle.",
    symvibe: "Halo et pulsation en boucle, comme dans Néon, sur fond chaud : Atelier et Sobre clair n'ont ni halo ni boucle.",
    sobre: "Pas de halo ni de boucle dans Sobre clair : seules des transitions au survol de la démo.",
  },
};

export const CONTROL_SECTIONS: ControlSection[] = [
  BUTTONS,
  FIELDS,
  SELECTION,
  BADGES,
  CARDS,
  OVERLAYS,
  TOOLTIPS,
  TOASTS,
  ANIMATIONS,
];

export function SectionIntro({ section, themeId }: { section: ControlSection; themeId: ThemeId }) {
  const themeNote = section.themeNote?.[themeId];

  return (
    <>
      <h2 id={`ds-section-${section.id}`} className="ds-section-title">
        {section.title}
      </h2>
      <p className="ds-description">{section.role}</p>
      <p className="ds-description">{section.usage}</p>
      {themeNote && <p className="ds-description">{themeNote}</p>}
    </>
  );
}

export function ControlSections({ themeId }: { themeId: ThemeId }) {
  const expressive = THEMES.find((theme) => theme.id === themeId)?.motion === "expressif";
  // Tenu par la page, hors de tout élément keyé sur le thème : le dialogue reste ouvert au changement de thème.
  const [liveDialogOpen, setLiveDialogOpen] = useState(false);

  return (
    <>
      <section className="ds-section" aria-labelledby={`ds-section-${BUTTONS.id}`}>
        <SectionIntro section={BUTTONS} themeId={themeId} />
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
        <SectionIntro section={FIELDS} themeId={themeId} />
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
      <section className="ds-section" aria-labelledby={`ds-section-${SELECTION.id}`}>
        <SectionIntro section={SELECTION} themeId={themeId} />
        <div className="ds-table-scroll">
          <table className="ds-button-matrix ds-selection-matrix">
            <thead>
              <tr>
                <th scope="col">Contrôle</th>
                {SELECTION_STATES.map((state) => (
                  <th key={state.label} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SELECTION_ROWS.map((row) => (
                <tr key={row.id} data-family={row.id}>
                  <th scope="row">{row.label}</th>
                  {SELECTION_STATES.map((state) => (
                    <td key={state.label}>
                      <SelectionControl row={row} state={state} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="ds-section" aria-labelledby={`ds-section-${BADGES.id}`}>
        <SectionIntro section={BADGES} themeId={themeId} />
        <div className="ds-table-scroll">
          <table className="ds-button-matrix">
            <thead>
              <tr>
                <th scope="col">Chip</th>
                {CHIP_STATES.map((state) => (
                  <th key={state.label} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr data-family="chip">
                <th scope="row">Filtre</th>
                {CHIP_STATES.map((state) => (
                  <td key={state.label}>
                    <button
                      type="button"
                      className={["ds-chip", state.className].filter(Boolean).join(" ")}
                      aria-pressed={state.selected === true}
                      disabled={state.disabled}
                    >
                      Agents actifs
                    </button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p className="ds-description">Statuts d'agent</p>
        <ul className="ds-section-body" aria-label="Statuts d'agent">
          {AGENT_STATUSES.map((status) => (
            <li key={status.id}>
              <span className={`ds-badge ds-badge-${status.id}`}>
                <span className="ds-badge-marker" aria-hidden="true">
                  {status.marker}
                </span>
                <span className="ds-badge-label">{status.label}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="ds-section" aria-labelledby={`ds-section-${CARDS.id}`}>
        <SectionIntro section={CARDS} themeId={themeId} />
        <div className="ds-table-scroll">
          <table className="ds-button-matrix">
            <thead>
              <tr>
                <th scope="col">Carte</th>
                {CARD_STATES.map((state) => (
                  <th key={state.label} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr data-family="card">
                <th scope="row">Carte agent</th>
                {CARD_STATES.map((state) => (
                  <td key={state.label}>
                    <button
                      type="button"
                      className={["ds-card", state.className].filter(Boolean).join(" ")}
                      aria-label={`Carte agent, état ${state.label}`}
                      disabled={state.disabled}
                    >
                      <span className="ds-card-title">Agent de revue</span>
                      <span className="ds-card-body">Prêt à lancer</span>
                    </button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section className="ds-section" aria-labelledby={`ds-section-${OVERLAYS.id}`}>
        <SectionIntro section={OVERLAYS} themeId={themeId} />
        <div className="ds-table-scroll">
          <table className="ds-button-matrix ds-overlay-matrix">
            <thead>
              <tr>
                <th scope="col">Élément</th>
                {OVERLAY_STATES.map((state) => (
                  <th key={state.id} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {OVERLAY_KINDS.map((kind) => (
                <tr key={kind.id} data-family={kind.id}>
                  <th scope="row">{kind.label}</th>
                  {OVERLAY_STATES.map((state) => {
                    const open = state.id === "open" || state.id === "focus";
                    const panelId = `ds-${kind.id}-demo-${state.id}`;
                    return (
                      <td key={state.id}>
                        <div className="ds-overlay-demo" data-state={state.label}>
                          <button
                            type="button"
                            className={["ds-btn ds-btn-ghost", state.id === "hover" && "is-hover"].filter(Boolean).join(" ")}
                            disabled={state.id === "disabled"}
                            aria-expanded={open}
                            aria-controls={open ? panelId : undefined}
                            aria-label={`${kind.label}, état ${state.label}`}
                          >
                            {kind.trigger}
                          </button>
                          {open && <OverlayPanel kind={kind.id} id={panelId} focused={state.id === "focus"} />}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="ds-overlay-live" data-state={liveDialogOpen ? "ouvert" : "fermé"}>
          <button
            type="button"
            className="ds-btn ds-btn-pill"
            aria-expanded={liveDialogOpen}
            aria-controls={liveDialogOpen ? "ds-live-dialog" : undefined}
            onClick={() => setLiveDialogOpen((open) => !open)}
          >
            {liveDialogOpen ? "Fermer le dialogue" : "Ouvrir le dialogue"}
          </button>
          {liveDialogOpen && (
            <OverlayPanel kind="dialog" id="ds-live-dialog" focused={false} onClose={() => setLiveDialogOpen(false)} />
          )}
        </div>
      </section>
      <section className="ds-section" aria-labelledby={`ds-section-${TOOLTIPS.id}`}>
        <SectionIntro section={TOOLTIPS} themeId={themeId} />
        <div className="ds-table-scroll">
          <table className="ds-button-matrix">
            <thead>
              <tr>
                <th scope="col">Élément</th>
                {TOOLTIP_STATES.map((state) => (
                  <th key={state.id} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr data-family="tooltip">
                <th scope="row">Infobulle</th>
                {TOOLTIP_STATES.map((state) => {
                  return (
                    <td key={state.id}>
                      <TooltipDemo tooltipId={`ds-tooltip-demo-${state.id}`} stateId={state.id} label={state.label} />
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section className="ds-section" aria-labelledby={`ds-section-${TOASTS.id}`}>
        <SectionIntro section={TOASTS} themeId={themeId} />
        <div className="ds-table-scroll">
          <table className="ds-button-matrix">
            <thead>
              <tr>
                <th scope="col">Élément</th>
                {TOAST_STATES.map((state) => (
                  <th key={state.label} scope="col">
                    {state.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr data-family="toast">
                <th scope="row">Toast</th>
                {TOAST_STATES.map((state) => (
                  <td key={state.label}>
                    <ToastDemo kind={state.kind} focus={state.focus} disabled={state.disabled} />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="ds-description">Variantes</p>
          <div className="ds-section-body ds-toast-variants">
            {(Object.keys(TOAST_KINDS) as Array<keyof typeof TOAST_KINDS>).map((kind) => (
              <ToastDemo key={kind} kind={kind} />
            ))}
          </div>
        </div>
      </section>
      <section className="ds-section" aria-labelledby={`ds-section-${ANIMATIONS.id}`}>
        <SectionIntro section={ANIMATIONS} themeId={themeId} />
        <div className="ds-section-body">
          <span className="ds-demo-pill">Agent au repos</span>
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
