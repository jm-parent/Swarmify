import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listenCorrectionAlerts, listenCorrectionUpdated, readCorrection } from "./correctionApi";
import { CORRECTION_ALERT_EVENT, CORRECTION_UPDATED_EVENT, type CorrectionAlertPayload, type CorrectionRecord } from "./types";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  vi.mocked(listen).mockClear();
});

function listenedHandler(eventName: string) {
  const call = vi.mocked(listen).mock.calls.find(([name]) => name === eventName);
  expect(call).toBeDefined();
  return call![1] as unknown as (event: { payload: unknown }) => void;
}

describe("correctionApi", () => {
  it("lit la correction de la review via read_correction", async () => {
    const record = { reviewId: "rev-1" } as CorrectionRecord;
    vi.mocked(invoke).mockResolvedValueOnce(record);

    await expect(readCorrection("ws-correction", "rev-1")).resolves.toBe(record);

    expect(invoke).toHaveBeenCalledWith("read_correction", { workspaceId: "ws-correction", reviewId: "rev-1" });
  });

  it("transmet la mise à jour de correction://updated puis se désabonne", async () => {
    const unlisten = vi.fn();
    vi.mocked(listen).mockResolvedValueOnce(unlisten);
    const handler = vi.fn();

    const stop = await listenCorrectionUpdated(handler);
    const record = { reviewId: "rev-1", state: "terminée" } as CorrectionRecord;
    listenedHandler(CORRECTION_UPDATED_EVENT)({ payload: record });

    expect(listen).toHaveBeenCalledWith(CORRECTION_UPDATED_EVENT, expect.any(Function));
    expect(handler).toHaveBeenCalledWith(record);

    stop();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("transmet chaque alerte de correction://alert au handler", async () => {
    const handler = vi.fn();
    await listenCorrectionAlerts(handler);
    const payload: CorrectionAlertPayload = {
      reviewId: "rev-1",
      kind: "decision",
      message: "Choix du style",
      question: "Quelle option ?",
      options: [{ id: "a", libelle: "A" }],
    };

    listenedHandler(CORRECTION_ALERT_EVENT)({ payload });

    expect(handler).toHaveBeenCalledWith(payload);
  });
});
