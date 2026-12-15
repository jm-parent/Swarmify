import { invoke } from "@tauri-apps/api/core";

export type OrchestratorModel = "claude-haiku-5.5" | "claude-sonnet-5.5" | "claude-opus-5.5";

const ORCHESTRATOR_MODELS: readonly OrchestratorModel[] = ["claude-haiku-5.5", "claude-sonnet-5.5", "claude-opus-5.5"];
export const DEFAULT_ORCHESTRATOR_MODEL: OrchestratorModel = "claude-sonnet-5.5";

export async function loadOrchestratorModel(): Promise<OrchestratorModel> {
  const stored = await invoke<string | null>("get_orchestrator_model");
  return ORCHESTRATOR_MODELS.find((model) => model === stored) ?? DEFAULT_ORCHESTRATOR_MODEL;
}

export function saveOrchestratorModel(model: OrchestratorModel): Promise<void> {
  return invoke<void>("set_orchestrator_model", { model });
}
