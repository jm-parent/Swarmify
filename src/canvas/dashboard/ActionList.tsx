import { useEffect, useRef, type ReactNode } from "react";
import { Clock, Eye, ListChecks, MessageSquareCheck, RefreshCw, Scale, Timer, Workflow, type LucideIcon } from "lucide-react";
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
import { formatDuree, formatHeure } from "./formatTime";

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

const ICON_SIZE = 14;

function filsOf(progress: ThreadProgress | undefined): string {
  if (!progress) return "—";
  return `${progress.resolus}/${progress.resolus + progress.enAttente}`;
}

function lectureOf(progress: ThreadProgress | undefined): string {
  const at = progress ? Date.parse(progress.lectureAt) : NaN;
  return Number.isNaN(at) ? "—" : formatHeure(at);
}

function constatsTotal(action: DashboardAction): number {
  return SEVERITIES.reduce((total, severity) => total + action.constats[severity], 0);
}

// Libellé visible seulement en infobulle et pour les lecteurs d'écran : la grille reste une suite d'icônes.
function Stat({ icon: Icon, label, value, wide = false }: { icon: LucideIcon; label: string; value: string; wide?: boolean }) {
  return (
    <span className={wide ? "dashboard-action__stat dashboard-action__stat--wide" : "dashboard-action__stat"} title={label}>
      <Icon size={ICON_SIZE} aria-hidden="true" />
      <span className="dashboard-action__stat-value">{value}</span>
      <span className="dashboard-action__sr">{label}</span>
    </span>
  );
}

function ActionStats({ action, progress }: { action: DashboardAction; progress: ThreadProgress | undefined }) {
  return (
    <span className="dashboard-action__grid">
      <Stat icon={Workflow} label="Étape" value={action.step} wide />
      <Stat icon={RefreshCw} label="Cycles" value={`${action.cycles.used}/${action.cycles.max}`} />
      <Stat icon={ListChecks} label="Constats" value={String(constatsTotal(action))} />
      <Stat icon={MessageSquareCheck} label="Fils résolus" value={filsOf(progress)} />
      <Stat icon={Timer} label="Durée" value={formatDuree(action.durationMs)} />
      <Stat icon={Scale} label="Verdict" value={action.verdict ? VERDICT_LABEL[action.verdict] : "—"} />
      <Stat icon={Clock} label="Début" value={formatHeure(action.startedAt)} />
      <Stat icon={Eye} label="Dernière lecture" value={lectureOf(progress)} />
    </span>
  );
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

// Une carte repliable par PR ; le détail de l'action sélectionnée s'affiche dans la carte de sa PR.
function PrGroups({
  actions,
  selectedKey,
  renderRow,
  renderDetail,
}: {
  actions: DashboardAction[];
  selectedKey: string | null;
  renderRow: (action: DashboardAction) => ReactNode;
  renderDetail: (action: DashboardAction) => ReactNode;
}) {
  return (
    <>
      {groupByPr(actions).map((groupe) => {
        const selected = groupe.actions.find((action) => action.key === selectedKey);
        return (
          <details key={groupe.key} className="dashboard-pr-card" open>
            <summary className="dashboard-pr-card__summary">
              <h4 className="dashboard-actions__group-title">
                #{groupe.prRef.number} {groupe.prRef.owner}/{groupe.prRef.repo}
                {groupe.prTitle && <> — {groupe.prTitle}</>}
              </h4>
            </summary>
            <ul className="dashboard-actions__list">{groupe.actions.map(renderRow)}</ul>
            {selected && renderDetail(selected)}
          </details>
        );
      })}
    </>
  );
}

export function ActionList({
  groupTitles,
  renderDetail,
}: {
  groupTitles: ReadonlyMap<string, string>;
  renderDetail: (action: DashboardAction) => ReactNode;
}) {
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

  const renderHead = (action: DashboardAction) => (
    <span className="dashboard-action__head">
      <span className="dashboard-action__group">
        Groupe {action.groupId === null ? "Sans groupe" : (groupTitles.get(action.groupId) ?? action.groupId)}
      </span>
      <span className={`dashboard-action__status dashboard-action__status--${STATUS_TONE[action.status]}`}>
        {STATUS_LABEL[action.status]}
      </span>
    </span>
  );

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
          {renderHead(action)}
          <ActionStats action={action} progress={threads[action.key]} />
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
    return (
      <li key={action.key} data-key={action.key}>
        <button
          type="button"
          className={selected ? "dashboard-action dashboard-action--selected" : "dashboard-action"}
          aria-pressed={selected}
          onClick={() => select(action.key)}
        >
          {renderHead(action)}
          <ActionStats action={action} progress={threads[action.key]} />
          {action.mergeOutcome && (
            <span className="dashboard-action__meta">
              Merge : {MERGE_RESULT_LABEL[action.mergeOutcome.result]}
              {action.mergeOutcome.reason && <> — {action.mergeOutcome.reason}</>}
            </span>
          )}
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
          <PrGroups
            actions={enCours}
            selectedKey={selectedKey}
            renderRow={renderEnCoursRow}
            renderDetail={renderDetail}
          />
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
          <PrGroups
            actions={historique}
            selectedKey={selectedKey}
            renderRow={renderHistoriqueRow}
            renderDetail={renderDetail}
          />
        )}
      </section>
    </>
  );
}
