import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  CORRECTION_ALERT_EVENT,
  CORRECTION_UPDATED_EVENT,
  type CorrectionAlertPayload,
  type CorrectionRecord,
} from "./types";

export function readCorrection(workspaceId: string, reviewId: string): Promise<CorrectionRecord | null> {
  return invoke<CorrectionRecord | null>("read_correction", { workspaceId, reviewId });
}

export function resumeCorrection(workspaceId: string, reviewId: string): Promise<CorrectionRecord> {
  return invoke<CorrectionRecord>("resume_correction", { workspaceId, reviewId });
}

export function answerDecision(
  workspaceId: string,
  reviewId: string,
  alerteId: string,
  optionId: string,
): Promise<CorrectionRecord> {
  return invoke<CorrectionRecord>("answer_decision", { workspaceId, reviewId, alerteId, optionId });
}

export function acknowledgeAlert(workspaceId: string, reviewId: string, cle: string): Promise<CorrectionRecord> {
  return invoke<CorrectionRecord>("acknowledge_alert", { workspaceId, reviewId, cle });
}

export function listenCorrectionUpdated(handler: (record: CorrectionRecord) => void): Promise<UnlistenFn> {
  return listen<CorrectionRecord>(CORRECTION_UPDATED_EVENT, (event) => handler(event.payload));
}

export function listenCorrectionAlerts(handler: (alerte: CorrectionAlertPayload) => void): Promise<UnlistenFn> {
  return listen<CorrectionAlertPayload>(CORRECTION_ALERT_EVENT, (event) => handler(event.payload));
}
