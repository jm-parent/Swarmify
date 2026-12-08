import { useEffect, useRef, type ReactNode } from "react";
import { useDashboardStore } from "./dashboardStore";
import {
  applyFilters,
  groupByPr,
  STATUS_LABEL,
  type DashboardAction,
  type DashboardActionStatus,
  type ThreadProgress,
} from "./actionModel";
import type { ConstatSeverity, ControlVerdict } from "../reviews/correction/types";
import { animateRowsEnter, animateStepProgress } from "./dashboardMotion";
import { formatDateHeure, formatDuree, formatHeure } from "./formatTime";

const MERGE_RESULT_LABEL: Record<"merged" | "refused" | "failed", string> = {
  merged: "fusionnée",
  refused: "refusée",
  failed: "échouée",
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

function pluriel(n: number, singulier: string, pluriel: string): string {
  return `${n} ${n > 1 ? pluriel : singulier}`;
}

function threadSummary(progress: ThreadProgress): string {
  return [
    pluriel(progress.commentaires, "commentaire", "commentaires"),
    pluriel(progress.reponses, "réponse", "réponses"),
    pluriel(progress.resolus, "résolu", "résolus"),
  ].join(" · ");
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

// Une en-tête par PR ; les lignes gardent leur propre référence « #N owner/repo » (redondance acceptée en v1).
function PrGroups({ actions, renderRow }: { actions: DashboardAction[]; renderRow: (action: DashboardAction) => ReactNode }) {
  return (
    <>
      {groupByPr(actions).map((groupe) => (
        <div key={groupe.key} className="dashboard-actions__group">
          <h4 className="dashboard-actions__group-title">
            #{groupe.prRef.number} {groupe.prRef.owner}/{groupe.prRef.repo}
            {groupe.prTitle && <> — {groupe.prTitle}</>}
          </h4>
          <ul className="dashboard-actions__list">{groupe.actions.map(renderRow)}</ul>
        </div>
      ))}
    </>
  );
}

export function ActionList({ groupTitles }: { groupTitles: ReadonlyMap<string, string> }) {
  const actions = useDashboardStore((s) => s.actions);
  const filters = useDashboardStore((s) => s.filters);
  const selectedKey = useDashboardStore((s) => s.selectedKey);
  const select = useDashboardStore((s) => s.select);
  const threads = useDashboardStore((s) => s.threads);
  const enCoursRef = useRef<HTMLElement>(null);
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
    const section = enCoursRef.current;
    if (!section || freshKeys.size === 0) return;
    const rows = Array.from(section.querySelectorAll<HTMLElement>("li[data-key]")).filter((row) =>
      freshKeys.has(row.dataset.key ?? ""),
    );
    animateRowsEnter(rows);
  }, [enCours]);

  const renderEnCoursRow = (action: DashboardAction) => {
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
          {threads[action.key] && <span className="dashboard-action__meta">{threadSummary(threads[action.key])}</span>}
          <StepProgress fraction={progressFraction(action.kind)} />
          {action.status === "en erreur" && action.errorMessage && (
            <span className="dashboard-action__error">{action.errorMessage}</span>
          )}
        </button>
      </li>
    );
  };

  const renderHistoriqueRow = (action: DashboardAction) => {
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
          {action.verdict && <span className="dashboard-action__meta">Verdict : {VERDICT_LABEL[action.verdict]}</span>}
          {constats && <span className="dashboard-action__meta">Constats : {constats}</span>}
          {threads[action.key] && <span className="dashboard-action__meta">{threadSummary(threads[action.key])}</span>}
          <span className="dashboard-action__meta">
            Cycles {action.cycles.used}/{action.cycles.max}
          </span>
          {action.mergeOutcome && (
            <span className="dashboard-action__meta">
              Merge : {MERGE_RESULT_LABEL[action.mergeOutcome.result]}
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
  };

  return (
    <>
      <section ref={enCoursRef} className="dashboard-actions" aria-labelledby="dashboard-actions-en-cours">
        <h3 id="dashboard-actions-en-cours" className="dashboard-actions__title">
          En cours
        </h3>
        {enCours.length === 0 ? (
          <p className="dashboard-actions__empty">
            {aucuneCorrespondance ? "Aucune action ne correspond aux filtres." : "Aucune action en cours"}
          </p>
        ) : (
          <PrGroups actions={enCours} renderRow={renderEnCoursRow} />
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
          <PrGroups actions={historique} renderRow={renderHistoriqueRow} />
        )}
      </section>
    </>
  );
}
