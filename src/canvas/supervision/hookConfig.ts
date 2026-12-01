import { invoke } from "@tauri-apps/api/core";

export type HookOutcome = "ok" | "skipped" | "error";

export interface HooksReport {
  claude: HookOutcome;
  codex: HookOutcome;
  copilot: HookOutcome;
  messages: string[];
}

export interface HooksStatus {
  enabled: boolean;
}

export function installHooks(): Promise<HooksReport> {
  return invoke<HooksReport>("install_hooks");
}

export function uninstallHooks(): Promise<HooksReport> {
  return invoke<HooksReport>("uninstall_hooks");
}

export function hooksStatus(): Promise<HooksStatus> {
  return invoke<HooksStatus>("hooks_status");
}
