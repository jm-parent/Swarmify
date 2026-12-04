import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useBoardApi, type CardSignal, type CardSignalState } from "../boardStore";

const POLL_INTERVAL_MS = 1000;
const KNOWN_STATES: readonly string[] = ["running", "waiting", "idle"];

type RawSignals = Record<string, { state: string; at: number; tool?: string | null }>;

function isSignalState(value: unknown): value is CardSignalState {
  return typeof value === "string" && KNOWN_STATES.includes(value);
}

function sanitize(raw: unknown): Record<string, CardSignal> {
  const out: Record<string, CardSignal> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue;
    const { state, at, tool } = entry as { state?: unknown; at?: unknown; tool?: unknown };
    if (isSignalState(state) && typeof at === "number" && Number.isFinite(at)) {
      out[id] = { state, at, tool: typeof tool === "string" ? tool : null };
    }
  }
  return out;
}

export function useCardSignals(): void {
  const store = useBoardApi();

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const raw = await invoke<RawSignals>("read_card_signals");
        if (active) store.getState().setSignals(sanitize(raw));
      } catch {
        // Un échec ponctuel garde les signaux précédents.
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [store]);
}
