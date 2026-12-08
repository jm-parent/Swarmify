import { useEffect, useRef } from "react";
import { useDashboardStore } from "./dashboardStore";
import { applyFilters, type DashboardAction, type DashboardActionStatus } from "./actionModel";
import type { ConstatSeverity, ControlVerdict } from "../reviews/correction/types";
import { animateRowsEnter, animateStepProgress } from "./dashboardMotion";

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

const SEVERITIES: readonly ConstatSeverity[] = ["bloquant", "majeur", "mineur", "information"];

const VERDICT_LABEL: Record<ControlVerdict, string> = {
  green: "vert",
  red: "rouge",
};

const IN_PROGRESS: ReadonlySet<DashboardActionStatus> = new Set(["en attente", "en cours", "en erreur"]);

// « En erreur » reste dans « En cours » : l'action peut encore être reprise.
function isInProgress(action: DashboardAction): boolean {
  return IN_PROGRESS.has(action.status);
}

function formatDuree(durationMs: number | null): string {
  return durationMs === null ? "—" : `${Math.round(durationMs / 1000)} s`;
}

function formatHeure(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function formatDateHeure(timestamp: number): string {
  return new Date(timestamp).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Position approximative dans le pipeline, pas un pourcentage mesuré.
function progressFraction(kind: DashboardAction["kind"]): number {
  switch (kind) {
    case "review":
      return 0.25;
    case "correction":
      return 0.5;
    case "controle":
      return 0.75;
    case "merge":
      return 1;
  }
}

function StepProgress({ fraction }: { fraction: number }) {
  const barRef = useRef<HTMLSpanElement>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    // Au montage, la position est posée sans animation : seul un changement d'étape joue.
    const anim = mountedRef.current ? animateStepProgress(bar, fraction) : undefined;
    mountedRef.current = true;
    if (!anim) bar.style.transform = `scaleX(${fraction})`;
  }, [fraction]);

  return (
    <span className="dashboard-action__progress" aria-hidden="true">
      <span ref={barRef} className="dashboard-action__progress-bar" />
    </span>
  );
}

export function ActionList({ groupTitles }: { groupTitles: ReadonlyMap<string, string> }) {
  const actions = useDashboardStore((s) => s.actions);
  const filters = useDashboardStore((s) => s.filters);
  const selectedKey = useDashboardStore((s) => s.selectedKey);
  const select = useDashboardStore((s) => s.select);
  const listRef = useRef<HTMLUListElement>(null);
  const seenKeysRef = useRef<Set<string>>(new Set());

  const filtersActifs = filters.status !== "all" || filters.repo !== "all" || filters.group !== "all";
  const visibles = applyFilters(actions, filters);
  // Le message de filtres vides n'a de sens que si la liste entière est vide, et il n'est affiché qu'une fois.
  const aucuneCorrespondance = filtersActifs && visibles.length === 0;
  const enCours = visibles.filter(isInProgress).sort((a, b) => b.startedAt - a.startedAt);
  const historique = visibles
    .filter((action) => !isInProgress(action))
    .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));

  // Le polling re-rend la liste : seules les lignes dont la clé apparaît pour la première fois sont animées.
  useEffect(() => {
    const freshKeys = new Set(enCours.map((action) => action.key).filter((key) => !seenKeysRef.current.has(key)));
    for (const key of freshKeys) seenKeysRef.current.add(key);
    const list = listRef.current;
    if (!list || freshKeys.size === 0) return;
    const rows = Array.from(list.children).filter(
      (row): row is HTMLElement => row instanceof HTMLElement && freshKeys.has(row.dataset.key ?? ""),
    );
    animateRowsEnter(rows);
  }, [enCours]);

  return (
    <>
      <section className="dashboard-actions" aria-labelledby="dashboard-actions-en-cours">
        <h3 id="dashboard-actions-en-cours" className="dashboard-actions__title">
          En cours
        </h3>
        {enCours.length === 0 ? (
          <p className="dashboard-actions__empty">
            {aucuneCorrespondance ? "Aucune action ne correspond aux filtres." : "Aucune action en cours"}
          </p>
        ) : (
          <ul ref={listRef} className="dashboard-actions__list">
            {enCours.map((action) => {
              const selected = action.key === selectedKey;
              return (
                <li key={action.key} data-key={action.key}>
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
                      Groupe {groupTitles.get(action.groupId) ?? action.groupId} · Étape : {action.step}
                    </span>
                    <span className="dashboard-action__meta">
                      Démarrée {formatHeure(action.startedAt)} · Durée {formatDuree(action.durationMs)}
                    </span>
                    <StepProgress fraction={progressFraction(action.kind)} />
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
      <section className="dashboard-actions" aria-labelledby="dashboard-actions-historique">
        <h3 id="dashboard-actions-historique" className="dashboard-actions__title">
          Historique
        </h3>
        {historique.length === 0 ? (
          // Quand la liste filtrée est vide, le message est déjà affiché dans « En cours ».
          aucuneCorrespondance ? null : <p className="dashboard-actions__empty">Aucune action terminée</p>
        ) : (
          <ul className="dashboard-actions__list">
            {historique.map((action) => {
              const selected = action.key === selectedKey;
              const constats = SEVERITIES.filter((severity) => action.constats[severity] > 0)
                .map((severity) => `${severity} ${action.constats[severity]}`)
                .join(" · ");
              return (
                <li key={action.key} data-key={action.key}>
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
                    {action.verdict && (
                      <span className="dashboard-action__meta">Verdict : {VERDICT_LABEL[action.verdict]}</span>
                    )}
                    {constats && <span className="dashboard-action__meta">Constats : {constats}</span>}
                    <span className="dashboard-action__meta">
                      Cycles {action.cycles.used}/{action.cycles.max}
                    </span>
                    {action.mergeOutcome && (
                      <span className="dashboard-action__meta">
                        Merge : {action.mergeOutcome.result}
                        {action.mergeOutcome.reason && <> — {action.mergeOutcome.reason}</>}
                      </span>
                    )}
                    <span className="dashboard-action__meta">
                      {action.endedAt !== undefined && <>Fin {formatDateHeure(action.endedAt)} · </>}
                      Durée {formatDuree(action.durationMs)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
