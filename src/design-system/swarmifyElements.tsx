import type { ReactNode } from "react";
import { SectionIntro, type ControlSection } from "./sections";
import type { ThemeId } from "./themes";

type ElementState = "actif" | "repos";
type Provider = "Claude" | "Codex";

interface StateProps {
  state: ElementState;
  animated: boolean;
}

const STATES: ElementState[] = ["repos", "actif"];
const STATE_LABEL: Record<ElementState, string> = { repos: "Repos", actif: "Actif" };
const TOOLS = ["+ Note", "+ Kanban", "+ Agent", "+ Groupe", "Exporter", "Importer"];

const AGENTS: Array<{ provider: Provider; name: string; state: ElementState; output: string }> = [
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

function stateClass(state: ElementState): string {
  return state === "actif" ? "is-active" : "is-repos";
}

function CommandBar({ state, animated }: StateProps) {
  return (
    <div className={`ds-command-bar ${stateClass(state)}`} role="group" aria-label="Barre de commande">
      {animated && state === "actif" ? <span className="ds-anim-orb" aria-hidden="true" /> : null}
      <span className="ds-command-state">
        <span aria-hidden="true">{state === "actif" ? "●" : "○"}</span>
        {STATE_LABEL[state]}
      </span>
      <input className="ds-command-input" aria-label="Commande" placeholder="Entrée pour envoyer · @ pour cibler…" />
      <button type="button" className="ds-command-button">
        Étendre
      </button>
      <button type="button" className="ds-command-button ds-command-send">
        Envoyer
      </button>
    </div>
  );
}

function ToolRail({ state }: StateProps) {
  return (
    <div className={`ds-tool-rail ${stateClass(state)}`} role="toolbar" aria-label="Outils">
      {TOOLS.map((tool) => (
        <button
          key={tool}
          type="button"
          className="ds-tool-button"
          aria-pressed={tool === "+ Agent" ? state === "actif" : undefined}
        >
          {tool}
        </button>
      ))}
    </div>
  );
}

function ZoomControl({ state }: StateProps) {
  return (
    <div className={`ds-zoom ${stateClass(state)}`} role="group" aria-label="Zoom">
      <button type="button" className="ds-zoom-step" aria-label="Zoom arrière">
        −
      </button>
      <output className="ds-zoom-value">{state === "actif" ? "64 %" : "100 %"}</output>
      <button type="button" className="ds-zoom-step" aria-label="Zoom avant">
        +
      </button>
    </div>
  );
}

function GroupFrame({ state, animated }: StateProps) {
  const running = state === "actif" ? GROUP_MEMBERS.filter((member) => member.running).length : 0;
  return (
    <div className={`ds-group-frame ${stateClass(state)}`}>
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

function AgentCard({ provider, name, state, output }: (typeof AGENTS)[number]) {
  const providerClass = provider === "Claude" ? "ds-agent-claude" : "ds-agent-codex";
  return (
    <article className={`ds-agent-card ${providerClass} ${stateClass(state)}`}>
      <header className="ds-agent-header">
        <span className="ds-agent-provider">{provider}</span>
        <span className="ds-agent-state">
          <span aria-hidden="true">{state === "actif" ? "●" : "○"}</span>
          {STATE_LABEL[state]}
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

function VisualLinks({ state }: StateProps) {
  return (
    <div className={`ds-link-diagram ${stateClass(state)}`}>
      <span className="ds-link-card">Claude · Frontend</span>
      <svg className="ds-link-svg" viewBox="0 0 64 40" aria-hidden="true" focusable="false">
        <path className="ds-link-path" d="M0 20 Q32 4 64 20" />
      </svg>
      <span className="ds-link-card">Codex · Backend</span>
    </div>
  );
}

function ElementRow({
  title,
  animated,
  render,
}: {
  title: string;
  animated: boolean;
  render: (props: StateProps) => ReactNode;
}) {
  return (
    <div className="ds-swarmify-element">
      <h3 className="ds-swarmify-name">{title}</h3>
      <div className="ds-swarmify-states">
        {STATES.map((state) => (
          <div key={state} className="ds-swarmify-cell">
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
  usage: "Envoyer une commande à un agent, lancer un outil, zoomer, regrouper des agents et lire leur état. L'état actif ou repos s'écrit en texte, pas seulement par la couleur.",
  states: ["repos", "actif"],
  themeNote: {
    atelier: "Pas de boucle ni de lueur dans cette section : l'état actif se lit par son libellé.",
    neon: "Boucles et lueurs propres à Néon : un orbe pulse dans la barre de commande active, un faisceau tourne autour du cadre de groupe actif, et les éléments actifs ont une lueur.",
    sobre: "Pas de boucle ni de lueur dans Sobre clair : l'état actif se lit par son libellé.",
  },
};

export function SwarmifyElements({ themeId }: { themeId: ThemeId }) {
  // Les décorations animées n'existent que dans le thème Néon : elles se démontent au changement de thème.
  const animated = themeId === "neon";
  return (
    <section className="ds-section" aria-labelledby={`ds-section-${SWARMIFY.id}`}>
      <SectionIntro section={SWARMIFY} themeId={themeId} />
      <ElementRow title="Barre de commande" animated={animated} render={(props) => <CommandBar {...props} />} />
      <ElementRow title="Rail d'outils" animated={animated} render={(props) => <ToolRail {...props} />} />
      <ElementRow title="Zoom" animated={animated} render={(props) => <ZoomControl {...props} />} />
      <ElementRow title="Cadre de groupe" animated={animated} render={(props) => <GroupFrame {...props} />} />
      <ElementRow title="Carte de module" animated={animated} render={(props) => <ModuleCard {...props} />} />
      <div className="ds-swarmify-element">
        <h3 className="ds-swarmify-name">Cartes agent (neuf agents)</h3>
        <div className="ds-agent-grid">
          {AGENTS.map((agent) => (
            <AgentCard key={agent.name} {...agent} />
          ))}
        </div>
      </div>
      <ElementRow title="Liens visuels" animated={false} render={(props) => <VisualLinks {...props} />} />
    </section>
  );
}
