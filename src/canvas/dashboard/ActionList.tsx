import { useDashboardStore } from "./dashboardStore";
import type { DashboardAction, DashboardActionStatus } from "./actionModel";

const STATUS_LABEL: Record<DashboardActionStatus, string> = {
  "en attente": "En attente",
  "en cours": "En cours",
  terminée: "Terminée",
  "en erreur": "En erreur",
  "PR fermée": "PR fermée",
};

const STATUS_TONE: Record<DashboardActionStatus, string> = {
  "en attente": "waiting",
  "en cours": "progress",
  terminée: "done",
  "en erreur": "error",
  "PR fermée": "closed",
};

const IN_PROGRESS: ReadonlySet<DashboardActionStatus> = new Set(["en attente", "en cours", "en erreur"]);

function isInProgress(action: DashboardAction): boolean {
  return IN_PROGRESS.has(action.status);
}

function formatDuree(durationMs: number | null): string {
  return durationMs === null ? "—" : `${Math.round(durationMs / 1000)} s`;
}

function formatHeure(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

export function ActionList() {
  const actions = useDashboardStore((s) => s.actions);
  const selectedKey = useDashboardStore((s) => s.selectedKey);
  const select = useDashboardStore((s) => s.select);

  const enCours = actions.filter(isInProgress).sort((a, b) => b.startedAt - a.startedAt);

  return (
    <section className="dashboard-actions" aria-labelledby="dashboard-actions-en-cours">
      <h3 id="dashboard-actions-en-cours" className="dashboard-actions__title">
        En cours
      </h3>
      {enCours.length === 0 ? (
        <p className="dashboard-actions__empty">Aucune action en cours</p>
      ) : (
        <ul className="dashboard-actions__list">
          {enCours.map((action) => {
            const selected = action.key === selectedKey;
            return (
              <li key={action.key}>
                <button
                  type="button"
                  className={selected ? "dashboard-action dashboard-action--selected" : "dashboard-action"}
                  aria-pressed={selected}
                  onClick={() => select(action.key)}
                >
                  <span className="dashboard-action__head">
                    <span className="dashboard-action__pr">
                      #{action.prRef.number} {action.prRef.owner}/{action.prRef.repo}
                      {action.prTitle && <> — {action.prTitle}</>}
                    </span>
                    <span className={`dashboard-action__status dashboard-action__status--${STATUS_TONE[action.status]}`}>
                      {STATUS_LABEL[action.status]}
                    </span>
                  </span>
                  <span className="dashboard-action__meta">
                    Groupe {action.groupId} · Étape : {action.step}
                  </span>
                  <span className="dashboard-action__meta">
                    Démarrée {formatHeure(action.startedAt)} · Durée {formatDuree(action.durationMs)}
                  </span>
                  {action.status === "en erreur" && action.errorMessage && (
                    <span className="dashboard-action__error">{action.errorMessage}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
