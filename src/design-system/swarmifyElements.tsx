import type { ReactNode } from "react";
import { SectionIntro, type ControlSection, type StateName } from "./sections";
import { THEMES, type ThemeId } from "./themes";

type Provider = "Claude" | "Codex";

interface StateProps {
  state: StateName;
  animated: boolean;
}

const STATES: StateName[] = ["repos", "survol", "focus", "actif", "désactivé"];
// La barre de commande est un champ : elle porte aussi l'état erreur (FR-008).
const COMMAND_STATES: StateName[] = [...STATES, "erreur"];
const STATE_LABEL: Record<StateName, string> = {
  repos: "Repos",
  survol: "Survol",
  focus: "Focus",
  actif: "Actif",
  "désactivé": "Désactivé",
  erreur: "Erreur",
};
const INTERACTION_CLASS: Partial<Record<StateName, string>> = {
  survol: "is-hover",
  focus: "is-focus",
  "désactivé": "is-disabled",
  erreur: "is-error",
};
const COMMAND_ERROR_ID = "ds-command-error";
// Les outils sont rangés par fonction : notes et tableau, agents et groupes, export et import.
const TOOL_GROUPS: string[][] = [
  ["+ Note", "+ Kanban"],
  ["+ Agent", "+ Groupe"],
  ["Exporter", "Importer"],
];
// Les cartes agent peuvent aussi tomber en erreur, comme la barre de commande.
const AGENT_STATES: StateName[] = [...STATES, "erreur"];

interface AgentProps {
  provider: Provider;
  name: string;
  output: string;
  state: StateName;
}

const SAMPLE_AGENT: Omit<AgentProps, "state"> = {
  provider: "Claude",
  name: "Frontend",
  output: "› Refactor du tableau de bord…",
};

const AGENTS: AgentProps[] = [
  { provider: "Claude", name: "Frontend", state: "actif", output: "› Refactor du tableau de bord…" },
  { provider: "Codex", name: "Backend", state: "repos", output: "Tâche terminée, en attente" },
  { provider: "Claude", name: "Testers", state: "actif", output: "› npm test -- --watch" },
  { provider: "Codex", name: "Reviewers", state: "repos", output: "En attente d'une PR" },
  { provider: "Claude", name: "Docs", state: "repos", output: "Aucune tâche assignée" },
  { provider: "Codex", name: "Design", state: "actif", output: "› Ajustement des tokens" },
  { provider: "Claude", name: "Infra", state: "repos", output: "Veille" },
  { provider: "Codex", name: "Scripts", state: "repos", output: "Veille" },
  { provider: "Claude", name: "Releases", state: "actif", output: "› Préparation du changelog" },
];

const GROUP_MEMBERS: Array<{ provider: Provider; running: boolean }> = [
  { provider: "Claude", running: true },
  { provider: "Codex", running: false },
  { provider: "Claude", running: true },
];

function stateClass(state: StateName): string {
  const base = state === "actif" ? "is-active" : "is-repos";
  const interaction = INTERACTION_CLASS[state];
  return interaction ? `${base} ${interaction}` : base;
}

// Survol, focus et désactivé sont des interactions : le libellé reste Actif, Repos ou Erreur.
function stateText(state: StateName): string {
  if (state === "actif") return "Actif";
  if (state === "erreur") return "Erreur";
  return "Repos";
}

function CommandBar({ state, animated }: StateProps) {
  const disabled = state === "désactivé";
  const invalid = state === "erreur";
  return (
    <>
      <div
        className={`ds-command-bar ${stateClass(state)}`}
        role="group"
        aria-label="Barre de commande"
        aria-disabled={disabled || undefined}
      >
        {animated && state === "actif" ? <span className="ds-anim-orb" aria-hidden="true" /> : null}
        <span className="ds-command-state">
          <span aria-hidden="true">{state === "actif" ? "●" : "○"}</span>
          {stateText(state)}
        </span>
        <span className="ds-command-label" aria-hidden="true">
          Commande
        </span>
        <input
          className="ds-command-input"
          aria-label="Commande"
          placeholder="Entrée pour envoyer · @ pour cibler…"
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? COMMAND_ERROR_ID : undefined}
        />
        <button type="button" className="ds-command-button" disabled={disabled}>
          Étendre
        </button>
        <button type="button" className="ds-command-button ds-command-send" disabled={disabled}>
          Envoyer
        </button>
      </div>
      {invalid ? (
        <p id={COMMAND_ERROR_ID} className="ds-command-error">
          Erreur : commande non envoyée, réessayez.
        </p>
      ) : null}
    </>
  );
}

function ToolRail({ state }: StateProps) {
  const disabled = state === "désactivé";
  return (
    <div
      className={`ds-tool-rail ${stateClass(state)}`}
      role="toolbar"
      aria-label="Outils"
      aria-disabled={disabled || undefined}
    >
      <span className="ds-tool-state">{stateText(state)}</span>
      {TOOL_GROUPS.map((group, index) => (
        <div key={group[0]} className="ds-tool-group">
          {index > 0 ? <span className="ds-tool-divider" aria-hidden="true" /> : null}
          {group.map((tool) => (
            <button key={tool} type="button" className="ds-tool-button" disabled={disabled}>
              {tool}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function ZoomControl({ state }: StateProps) {
  const disabled = state === "désactivé";
  return (
    <div className={`ds-zoom ${stateClass(state)}`} role="group" aria-label="Zoom" aria-disabled={disabled || undefined}>
      <button type="button" className="ds-zoom-step" aria-label="Zoom arrière" disabled={disabled}>
        −
      </button>
      <output className="ds-zoom-value">100 %</output>
      <button type="button" className="ds-zoom-step" aria-label="Zoom avant" disabled={disabled}>
        +
      </button>
    </div>
  );
}

function GroupFrame({ state, animated }: StateProps) {
  const running = state === "actif" ? GROUP_MEMBERS.filter((member) => member.running).length : 0;
  return (
    <div
      className={`ds-group-frame ${stateClass(state)}`}
      role="group"
      aria-label="Groupe Backend"
      aria-disabled={state === "désactivé" || undefined}
    >
      {animated && state === "actif" ? <span className="ds-anim-beam" aria-hidden="true" /> : null}
      <div className="ds-group-label">
        <span className="ds-group-dot" aria-hidden="true" />
        <span className="ds-group-name">Backend</span>
        <span className="ds-group-count">{`${GROUP_MEMBERS.length} · ${running} ${running > 1 ? "actifs" : "actif"}`}</span>
      </div>
      <ul className="ds-group-members">
        {GROUP_MEMBERS.map((member, index) => (
          <li key={index} className={`ds-group-member ds-group-${member.provider.toLowerCase()}`}>
            {member.provider}
          </li>
        ))}
      </ul>
    </div>
  );
}

function AgentCard({ provider, name, state, output }: AgentProps) {
  const providerClass = provider === "Claude" ? "ds-agent-claude" : "ds-agent-codex";
  return (
    <article className={`ds-agent-card ${providerClass} ${stateClass(state)}`}>
      <header className="ds-agent-header">
        <span className="ds-agent-provider">{provider}</span>
        <span className="ds-agent-state">
          <span aria-hidden="true">{state === "actif" ? "●" : "○"}</span>
          {stateText(state)}
        </span>
      </header>
      <p className="ds-agent-name">{name}</p>
      <p className="ds-agent-output">{output}</p>
    </article>
  );
}

function ModuleCard({ state }: StateProps) {
  return (
    <article className={`ds-module-card ${stateClass(state)}`}>
      <p className="ds-module-kind">Module</p>
      <p className="ds-module-title">Journal de build</p>
      <p className="ds-module-meta">{state === "actif" ? "Exécution en cours" : "En attente"}</p>
    </article>
  );
}

function VisualLinks({ state, signal }: StateProps & { signal: boolean }) {
  return (
    <div
      className={`ds-link-diagram ${stateClass(state)}`}
      role="group"
      aria-label="Lien visuel Claude · Frontend vers Codex · Backend"
      aria-disabled={state === "désactivé" || undefined}
    >
      <span className="ds-link-card">Claude · Frontend</span>
      <svg className="ds-link-svg" viewBox="0 0 64 40" aria-hidden="true" focusable="false">
        <path className="ds-link-path" d="M0 20 Q32 4 64 20" />
        {signal && state === "actif" ? <circle className="ds-link-signal ds-anim-flow" r="1.6" /> : null}
      </svg>
      <span className="ds-link-card">Codex · Backend</span>
    </div>
  );
}

function ElementRow({
  title,
  animated,
  states = STATES,
  render,
}: {
  title: string;
  animated: boolean;
  states?: StateName[];
  render: (props: StateProps) => ReactNode;
}) {
  return (
    <div className="ds-swarmify-element">
      <h3 className="ds-swarmify-name">{title}</h3>
      <div className="ds-swarmify-states">
        {states.map((state) => (
          <div key={state} className="ds-swarmify-cell" data-state={state}>
            <span className="ds-swarmify-cell-label">{STATE_LABEL[state]}</span>
            {render({ state, animated })}
          </div>
        ))}
      </div>
    </div>
  );
}

export const SWARMIFY: ControlSection = {
  id: "swarmify",
  title: "Swarmify",
  role: "Éléments de pilotage des agents : barre de commande, rail d'outils, zoom, cadre de groupe, cartes agent et carte de module.",
  usage: "Envoyer une commande, lancer un outil, zoomer, regrouper des agents. L'état se lit par la couleur et par un libellé écrit ; les liens visuels se lisent par la couleur ou le tracé. L'erreur de la barre de commande porte un message écrit.",
  states: COMMAND_STATES,
  themeNote: {
    atelier: "Pas de boucle ni de lueur dans cette section : l'état actif se lit par la couleur, et par son libellé là où il est écrit.",
    neon: "Boucles et lueurs propres à Néon : un orbe pulse dans la barre de commande active, un faisceau tourne autour du cadre de groupe actif, et la barre de commande, le cadre de groupe, la carte de module et le tracé du lien actif ont une lueur.",
    symvibe: "Boucles et lueurs comme dans Néon, sur fond chaud : un orbe pulse dans la barre de commande active, un faisceau tourne autour du cadre de groupe actif, et la barre de commande, le cadre de groupe, la carte de module et le tracé du lien actif ont une lueur. Symvibe ajoute un balayage sur les cartes, un signal qui parcourt le lien actif et une entrée animée des cellules.",
    sobre: "Pas de boucle ni de lueur dans Sobre clair : l'état actif se lit par la couleur, et par son libellé là où il est écrit.",
  },
};

export function SwarmifyElements({ themeId }: { themeId: ThemeId }) {
  // Les décorations animées suivent le mouvement expressif (Néon et Symvibe) : elles se démontent au changement de thème.
  const animated = THEMES.find((theme) => theme.id === themeId)?.motion === "expressif";
  return (
    <section className="ds-section" aria-labelledby={`ds-section-${SWARMIFY.id}`}>
      <SectionIntro section={SWARMIFY} themeId={themeId} />
      <ElementRow
        title="Barre de commande"
        animated={animated}
        states={COMMAND_STATES}
        render={(props) => <CommandBar {...props} />}
      />
      <ElementRow title="Rail d'outils" animated={animated} render={(props) => <ToolRail {...props} />} />
      <ElementRow title="Zoom" animated={animated} render={(props) => <ZoomControl {...props} />} />
      <ElementRow title="Cadre de groupe" animated={animated} render={(props) => <GroupFrame {...props} />} />
      <ElementRow title="Carte de module" animated={animated} render={(props) => <ModuleCard {...props} />} />
      <ElementRow
        title="Carte agent"
        animated={false}
        states={AGENT_STATES}
        render={({ state }) => (
          <AgentCard
            {...SAMPLE_AGENT}
            state={state}
            output={state === "erreur" ? "Erreur : connexion perdue, relancez l'agent." : SAMPLE_AGENT.output}
          />
        )}
      />
      <div className="ds-swarmify-element">
        <h3 className="ds-swarmify-name">Cartes agent (neuf agents)</h3>
        <div className="ds-agent-grid">
          {AGENTS.map((agent) => (
            <AgentCard key={agent.name} {...agent} />
          ))}
        </div>
      </div>
      <div className="ds-swarmify-element">
        <h3 className="ds-swarmify-name">Grille sans agent</h3>
        <p className="ds-agent-empty">Aucun agent pour l'instant. Utilisez « + Agent » pour en créer un.</p>
      </div>
      <ElementRow
        title="Liens visuels"
        animated={false}
        render={(props) => <VisualLinks {...props} signal={themeId === "symvibe"} />}
      />
    </section>
  );
}
