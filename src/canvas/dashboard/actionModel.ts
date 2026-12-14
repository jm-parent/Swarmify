import type { ReviewRecord } from "../persistence";
import type { Alerte, Constat, ConstatEcarte, ConstatSeverity, ControlVerdict, CorrectionRecord } from "../reviews/correction/types";
import type { PrRef } from "../types";
import type { DashboardFilters } from "./dashboardStore";

export type DashboardActionStatus = "en attente" | "en cours" | "terminée" | "en erreur" | "PR fermée";

export const STATUS_LABEL: Record<DashboardActionStatus, string> = {
  "en attente": "En attente",
  "en cours": "En cours",
  terminée: "Terminée",
  "en erreur": "En erreur",
  "PR fermée": "PR fermée",
};

export interface DashboardAction {
  key: string;
  kind: "review" | "correction" | "controle" | "merge";
  prRef: PrRef;
  prTitle?: string;
  groupId: string | null;
  status: DashboardActionStatus;
  step: string;
  startedAt: number;
  endedAt?: number;
  durationMs: number | null;
  verdict?: ControlVerdict;
  constats: Record<ConstatSeverity, number>;
  constatList: Constat[];
  decisions: ConstatEcarte[];
  failedReviewers: { name: string; reason: string }[];
  cycles: { used: number; max: number };
  alertes: Alerte[];
  errorMessage?: string;
  dismissed: boolean;
  // Faux quand read_review_report ne renvoie ni texte ni rien : le rapport est absent ou illisible.
  reportAvailable: boolean;
  correctionUnreadable: boolean;
  // Vrai pour une correction arrêtée, interrompue ou terminée (aussi sur PR fermée) ; faux pour une revue seule.
  archivable: boolean;
  // Vrai tant que la correction tourne ou attend une décision, y compris sur PR fermée : elle n'est pas archivable.
  correctionActive: boolean;
  mergeOutcome?: NonNullable<CorrectionRecord["mergeOutcome"]>;
  github: { prUrl: string; commentsUrl: string };
}

export type ThreadProgress = { commentaires: number; reponses: number; resolus: number; enAttente: number; lectureAt: string };

// Stocké hors de DashboardAction : setActions remplace la liste à chaque tick, ce champ serait effacé.
export function toThreadProgress(counts: { comments: number; replies: number; resolved: number }, lectureAt: string): ThreadProgress {
  return {
    commentaires: counts.comments,
    reponses: counts.replies,
    resolus: counts.resolved,
    enAttente: Math.max(0, counts.comments - counts.resolved),
    lectureAt,
  };
}

// Un filtre « all » ne restreint pas ; les actions gardent l'ordre d'entrée.
export function applyFilters(actions: DashboardAction[], filters: DashboardFilters): DashboardAction[] {
  return actions.filter(
    (action) =>
      (filters.status === "all" || action.status === filters.status) &&
      (filters.repo === "all" || `${action.prRef.owner}/${action.prRef.repo}` === filters.repo) &&
      (filters.group === "all" || groupKeyOf(action) === filters.group),
  );
}

// Clé de filtre d'une action : vide quand la revue n'a pas encore de groupe.
export function groupKeyOf(action: Pick<DashboardAction, "groupId">): string {
  return action.groupId ?? "";
}

export interface PrGroup {
  key: string;
  prRef: PrRef;
  prTitle?: string;
  actions: DashboardAction[];
}

// Une revue = une PR en v1. Groupes dans l'ordre de première apparition ; actions par startedAt croissant (ordre du pipeline).
export function groupByPr(actions: DashboardAction[]): PrGroup[] {
  const groups = new Map<string, PrGroup>();
  for (const action of actions) {
    const key = `${action.prRef.owner}/${action.prRef.repo}#${action.prRef.number}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, prRef: action.prRef, actions: [] };
      groups.set(key, group);
    }
    group.prTitle ??= action.prTitle;
    group.actions.push(action);
  }
  for (const group of groups.values()) group.actions.sort((a, b) => a.startedAt - b.startedAt);
  return [...groups.values()];
}

const CYCLES_MAX = 2;

type Stage = Pick<DashboardAction, "kind" | "status" | "step" | "errorMessage" | "mergeOutcome">;

// Une correction absente de la map n'a pas été lancée ; « illisible » signale une lecture en échec.
export function buildDashboardActions(
  reviews: readonly ReviewRecord[],
  corrections: ReadonlyMap<string, CorrectionRecord | "illisible">,
  now: number,
  isPrClosed: (prRef: PrRef) => boolean = () => false,
  availableReports: ReadonlySet<string> = new Set(),
): DashboardAction[] {
  return reviews.map((review) => {
    const entry = corrections.get(review.reviewId);
    const record = entry === undefined || entry === "illisible" ? undefined : entry;
    const stage = stageOf(review, entry);
    const closedInProgress = stage.status === "en attente" || stage.status === "en cours";
    const status = closedInProgress && isPrClosed(review.prRef) ? "PR fermée" : stage.status;
    const endedAt = status === "terminée" ? record?.updatedAt : undefined;
    const constats: Record<ConstatSeverity, number> = { bloquant: 0, majeur: 0, mineur: 0, information: 0 };
    for (const constat of record?.triage ?? []) constats[constat.severity ?? "information"] += 1;

    return {
      key: review.reviewId,
      kind: stage.kind,
      prRef: review.prRef,
      prTitle: review.prTitle,
      groupId: review.groupId,
      status,
      step: stage.step,
      startedAt: review.startedAt,
      endedAt,
      durationMs: dureeMs(status, review.startedAt, endedAt, now),
      verdict: record?.controlReview?.outcome?.verdict,
      constats,
      constatList: record?.triage ?? [],
      decisions: record?.rejected ?? [],
      failedReviewers: review.failedReviewers,
      cycles: { used: record?.cycles ?? 0, max: CYCLES_MAX },
      alertes: record?.alertes ?? [],
      errorMessage: status === "en erreur" ? stage.errorMessage : undefined,
      dismissed: review.dismissed,
      reportAvailable: availableReports.has(review.reviewId),
      correctionUnreadable: entry === "illisible",
      archivable: isArchivable(stage.kind, record),
      correctionActive: isCorrectionActive(record),
      mergeOutcome: stage.mergeOutcome,
      github: githubLinks(review.prRef),
    };
  });
}

// Calculé sur l'état de la correction, pas sur le libellé affiché : une correction Running sur PR fermée reste non archivable.
function isArchivable(kind: DashboardAction["kind"], record: CorrectionRecord | undefined): boolean {
  if (kind === "review" || record === undefined) return false;
  return record.state === "terminée" || record.state === "arrêtée" || record.state === "interrompue";
}

function isCorrectionActive(record: CorrectionRecord | undefined): boolean {
  return record?.state === "en attente" || record?.state === "en cours" || record?.state === "alerte";
}

function githubLinks({ owner, repo, number }: PrRef): DashboardAction["github"] {
  const prUrl = `https://github.com/${owner}/${repo}/pull/${number}`;
  // Les commentaires inline de Swarmify se lisent dans l'onglet Files.
  return { prUrl, commentsUrl: `${prUrl}/files` };
}

function stageOf(review: ReviewRecord, entry: CorrectionRecord | "illisible" | undefined): Stage {
  const reviewError = review.errorReason ?? review.failedReviewers[0]?.reason;
  if (entry === "illisible") {
    const status = review.state === "error" ? "en erreur" : review.state === "running" ? "en cours" : "terminée";
    return { kind: "review", status, step: "rapport indisponible", errorMessage: reviewError };
  }
  if (review.state === "error") return { kind: "review", status: "en erreur", step: "Review en erreur", errorMessage: reviewError };
  if (review.state === "running") return { kind: "review", status: "en cours", step: "Review en cours" };
  if (entry === undefined) return { kind: "review", status: "terminée", step: "Review terminée, correction non lancée" };
  return correctionStage(entry, reviewError);
}

function correctionStage(record: CorrectionRecord, reviewError: string | undefined): Stage {
  switch (record.state) {
    case "terminée":
      return {
        kind: "merge",
        status: "terminée",
        step: "Merge fait",
        mergeOutcome: record.mergeOutcome?.result === "merged" ? record.mergeOutcome : undefined,
      };
    case "en attente":
      return { kind: "correction", status: "en attente", step: "En attente de démarrage" };
    case "en cours":
      if (enControle(record)) return { kind: "controle", status: "en cours", step: "Contrôle en cours" };
      return {
        kind: "correction",
        status: "en cours",
        step: record.tasks.length === 0 ? "En attente de démarrage" : "Correction par le dev en cours",
      };
    case "alerte":
      return { kind: enControle(record) ? "controle" : "correction", status: "en cours", step: "Décision ouverte, à traiter" };
    case "arrêtée":
    case "interrompue":
      return {
        kind: enControle(record) ? "controle" : "correction",
        status: "en erreur",
        step: record.state === "arrêtée" ? "Correction arrêtée" : "Correction interrompue",
        errorMessage: record.alertes?.[0]?.message ?? reviewError,
      };
    default:
      return { kind: "correction", status: "en attente", step: "En attente de démarrage" };
  }
}

// Le contrôle est l'étape suivante quand tous les devs ont fini et qu'aucun verdict n'existe encore.
function enControle(record: CorrectionRecord): boolean {
  if (record.controlReview?.status === "pending") return true;
  return record.controlReview === undefined && record.tasks.length > 0 && record.tasks.every((task) => task.state === "terminée");
}

function dureeMs(status: DashboardActionStatus, startedAt: number, endedAt: number | undefined, now: number): number | null {
  const fin = status === "en cours" ? now : status === "terminée" ? endedAt : undefined;
  if (fin === undefined) return null;
  const duree = fin - startedAt;
  return duree < 0 ? null : duree;
}
