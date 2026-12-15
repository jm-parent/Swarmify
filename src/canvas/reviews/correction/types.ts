export type CorrectionState = "en attente" | "en cours" | "terminée" | "arrêtée" | "interrompue" | "alerte";

export type ConstatSeverity = "bloquant" | "majeur" | "mineur" | "information";

export type ConstatStatus = "a_traiter" | "corrige" | "ecarte" | "echec";

export interface Constat {
  id: string;
  severity?: ConstatSeverity;
  path: string;
  line: number;
  commentId?: string;
  status: ConstatStatus;
}

export type TacheState = "en attente" | "en cours" | "terminée" | "échec";

export interface Tache {
  id: string;
  constatIds: string[];
  agent: string;
  state: TacheState;
  commitSha?: string;
  fichiers?: string[];
  dependsOn?: string[];
}

export interface ConstatEcarte {
  constatId: string;
  justification: string;
}

export interface AlerteOption {
  id: string;
  libelle: string;
}

export type AlerteKind = "decision" | "blocage";

export interface Alerte {
  kind: AlerteKind;
  // Jeton d'une décision ouverte, renvoyé à answer_decision pour refuser une réponse périmée.
  id?: string;
  message: string;
  agent?: string;
  question?: string;
  options?: AlerteOption[];
  reponse?: string;
  // Occurrence d'un blocage de revue de contrôle (blocage.json) ; sert à distinguer deux blocages de même message.
  occurrence?: string;
}

export interface CorrectionRecord {
  version: 1;
  reviewId: string;
  headSha: string;
  state: CorrectionState;
  cycles: number;
  // Tête sur laquelle la correction a été rebasée (absente tant qu'il n'y a pas eu de rebase).
  targetHead?: string;
  // Nombre de revues de contrôle lancées ; absent des enregistrements antérieurs à U18.
  controlRuns?: number;
  triage: Constat[];
  tasks: Tache[];
  rejected: ConstatEcarte[];
  // Absent quand il n'y a aucune alerte ouverte ou répondue (data-model.md).
  alertes?: Alerte[];
  // Clés (cleAlerte) des alertes que l'utilisateur a acquittées depuis le bandeau ; elles ne comptent plus en attente.
  alertesAcquittees?: string[];
  controlReview?: ControlReview;
  mergeOutcome?: { result: "merged" | "refused" | "failed"; reason?: string };
  createdAt: number;
  updatedAt: number;
}

// Clé stable d'une alerte. Un blocage de revue de contrôle est identifié par sa revue et son occurrence (le message n'entre pas dans la clé) ; un blocage sans occurrence (absente ou null) et une décision gardent le format fondé sur le message, pour qu'un blocage distinct ne soit pas masqué par un acquittement antérieur.
export function cleAlerte(alerte: Alerte, reviewId: string): string {
  if (alerte.kind === "blocage" && alerte.occurrence !== undefined && alerte.occurrence !== null) {
    return `${reviewId}:blocage:${alerte.occurrence}`;
  }
  return [alerte.kind, alerte.agent ?? "", alerte.id ?? "", alerte.message].join("\u001f");
}

export interface ControlReviewPayload {
  workspaceId: string;
  reviewId: string;
  controlReviewId: string;
  branch: string;
  worktree: string;
  headSha: string;
  retryDelayMs: number;
}

export type ControlVerdict = "green" | "red";

export interface ControlReviewOutcome {
  verdict: ControlVerdict;
  blockingFindings: number;
  reviewFolder: string;
}

export interface ControlReview {
  status: "pending" | "done";
  outcome?: ControlReviewOutcome;
}

export interface CorrectionAlertPayload extends Omit<Alerte, "reponse"> {
  reviewId: string;
}

export type DispatchRole = "orchestrateur" | "dev" | "architecte" | "reviewer" | "testeur" | "autre";

export interface DispatchAgent {
  role: DispatchRole;
  name: string;
  brief: string;
}

export interface DispatchPlan {
  kind: "review" | "dev";
  workspaceId: string;
  reviewId: string;
  agents: DispatchAgent[];
  /** Worktree de correction, cwd des agents dev. `null` pour un plan review. */
  worktree: string | null;
  /** Délai avant la relance unique d'un dev en échec (FR-035). Absent pour un plan review. */
  retryDelayMs?: number;
  /** Branche de la PR : les devs y poussent leur commit. Absente pour un plan review. */
  headRefName?: string;
}

export type DispatchOutcome = "started" | "refused";

export type ReportDispatchInput = {
  workspaceId: string;
  reviewId: string;
  outcome: DispatchOutcome;
  message?: string;
};

export const CORRECTION_UPDATED_EVENT = "correction://updated";
export const CORRECTION_ALERT_EVENT = "correction://alert";
export const CORRECTION_DISPATCH_EVENT = "correction://dispatch";
export const CORRECTION_CONTROL_REVIEW_EVENT = "correction://control-review";
