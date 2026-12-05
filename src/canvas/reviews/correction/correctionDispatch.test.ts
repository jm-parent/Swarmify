import { listen } from "@tauri-apps/api/event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "../../../chat/commands";
import type { ChatContext } from "../../../chat/commands";
import { forgetChat, setChatContext } from "../../../chat/chatRegistry";
import { createBoardStore } from "../../boardStore";
import { startCorrectionDispatch } from "./correctionDispatch";
import { CORRECTION_DISPATCH_EVENT, type DispatchPlan } from "./types";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

type Handler = (event: { payload: DispatchPlan }) => void;
let handler: Handler;

beforeAll(() => {
  startCorrectionDispatch();
  expect(listen).toHaveBeenCalledWith(CORRECTION_DISPATCH_EVENT, expect.any(Function));
  handler = vi.mocked(listen).mock.calls[0][1] as unknown as Handler;
});

afterEach(() => {
  forgetChat("ws-correction");
});

function plan(...agents: DispatchPlan["agents"]): DispatchPlan {
  return { workspaceId: "ws-correction", reviewId: "rev-1", agents };
}

function context(): ChatContext {
  const store = createBoardStore("ws-correction", "C:\\projet", []);
  return {
    store,
    screenCenter: () => ({ x: 0, y: 0 }),
    fitView: vi.fn(),
    resetZoom: vi.fn(),
    centerOn: vi.fn(),
    setZoom: vi.fn(),
    reorganize: vi.fn(() => true),
    openImagePicker: vi.fn(),
  };
}

const ORCH = { role: "orchestrateur" as const, name: "Orchestrateur", brief: "C:\\rev\\briefs\\orchestrateur.md" };
const ARCHI = { role: "architecte" as const, name: "Architecte", brief: "C:\\rev\\briefs\\architecte.md" };
const DEV = (n: number) => ({ role: "dev" as const, name: `Dev ${n}`, brief: `C:\\rev\\briefs\\dev-${n}.md` });

function agentCards(ctx: ChatContext) {
  return ctx.store.getState().nodes.filter((node) => node.type === "agent");
}

describe("dispatch de correction", () => {
  it("refuse un plan de 5 agents sans créer de carte", () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI, DEV(1), DEV(2), DEV(3)) });

    expect(agentCards(ctx)).toHaveLength(0);
    expect(ctx.reorganize).not.toHaveBeenCalled();
  });

  it("crée une carte par agent d'un plan valide puis réorganise", () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: plan(ORCH, ARCHI) });

    expect(agentCards(ctx).map((node) => node.data.title)).toEqual(["Orchestrateur", "Architecte"]);
    expect(ctx.reorganize).toHaveBeenCalledOnce();
  });

  it("diffère le plan tant que le board du workspace n'est pas ouvert", () => {
    const ctx = context();

    handler({ payload: plan(ORCH, ARCHI) });
    expect(agentCards(ctx)).toHaveLength(0);

    setChatContext("ws-correction", ctx);
    expect(agentCards(ctx)).toHaveLength(2);
  });

  it("refuse un brief au chemin dangereux pour PowerShell, sans carte", () => {
    const ctx = context();
    setChatContext("ws-correction", ctx);

    handler({ payload: plan({ ...ORCH, brief: 'C:\\rev\\"x".md' }, ARCHI) });

    expect(agentCards(ctx)).toHaveLength(0);
  });
});
