// @vitest-environment jsdom
import { act, createElement, type MouseEventHandler, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NodeProps } from "@xyflow/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardContext, createBoardStore } from "../boardStore";
import { onPtyExit, ptySpawn } from "../terminal/ptyBridge";
import { agentLogPath } from "../agentLog";
import { submitWhenReady } from "../terminal/submit";
import type { BoardNode } from "../types";
import { AgentCard, statusFromSignal } from "./AgentCard";

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    loadAddon() {}
    open() {}
    reset() {}
    write() {}
    attachCustomKeyEventHandler() {}
    attachCustomWheelEventHandler() {}
    onData() {
      return { dispose() {} };
    }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock("../terminal/ptyBridge", () => ({
  onPtyOutput: vi.fn(async () => () => {}),
  onPtyExit: vi.fn(async () => () => {}),
  ptySpawn: vi.fn(async () => {}),
  ptyWrite: vi.fn(async () => {}),
  ptyKill: vi.fn(async () => {}),
  ptyResize: vi.fn(async () => {}),
  sessionForCard: vi.fn(),
}));
vi.mock("../providers", () => ({ PROVIDERS: [], useCliStatus: () => null }));
vi.mock("../agentLog", () => ({
  agentLogPath: vi.fn(async () => "C:\\data\\workspaces\\ws\\logs\\lea-1.log"),
  logAgentLine: vi.fn(),
}));
vi.mock("../terminal/submit", () => ({
  awaitPtyQuiet: vi.fn(async () => {}),
  markPtyOutput: vi.fn(),
  submitWhenReady: vi.fn(async () => {}),
}));
// Rend le logo de rôle et le titre dans le DOM ; garde les props pour tester le câblage vers CardFrame.
const frame = vi.hoisted(() => ({
  props: null as null | { titleValue?: string; onTitleChange?: (value: string) => void },
}));
vi.mock("./CardFrame", () => ({
  CardFrame: (props: {
    children: ReactNode;
    leading?: ReactNode;
    titleValue?: string;
    onTitleChange?: (value: string) => void;
    onContextMenu?: MouseEventHandler<HTMLDivElement>;
  }) => {
    frame.props = props;
    return createElement(
      "div",
      { onContextMenu: props.onContextMenu },
      props.leading,
      createElement("span", { className: "card-title" }, props.titleValue),
      props.children,
    );
  },
}));
vi.mock("../modals/CliHistoryModal", () => ({
  CliHistoryModal: (props: { personId: string; title: string }) =>
    createElement("div", { "data-testid": "cli-history-modal" }, `${props.personId}:${props.title}`),
}));

describe("statusFromSignal", () => {
  it("reprend l'état du signal : waiting, running puis idle après un waiting (Stop)", () => {
    expect(statusFromSignal("waiting", 10, undefined)).toBe("waiting");
    expect(statusFromSignal("running", 20, undefined)).toBe("running");
    expect(statusFromSignal("waiting", 30, undefined)).toBe("waiting");
    expect(statusFromSignal("idle", 40, undefined)).toBe("idle");
  });

  it("ignore un signal antérieur au dernier lancement de la carte", () => {
    expect(statusFromSignal("waiting", 99, 100)).toBeNull();
    expect(statusFromSignal("running", 100, 100)).toBe("running");
  });

  it("ne produit rien sans signal", () => {
    expect(statusFromSignal(undefined, undefined, 100)).toBeNull();
  });
});

describe("AgentCard", () => {
  let container: HTMLDivElement;
  let root: Root;
  let cardCount = 0;

  beforeAll(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  // Rend la carte, attend son lancement (ptySpawn puis launchedAt) : seul un signal postérieur à launchedAt compte.
  async function renderRunningCard(reviewId?: string) {
    const node = {
      id: "agent1",
      type: "agent",
      position: { x: 0, y: 0 },
      data: {
        title: "Reviewer",
        status: "idle",
        collapsed: false,
        terminal: { shell: "powershell", preset: "shell", cwd: "C:\\projet", sessionId: "s1" },
        reviewId,
        reviewer: reviewId ? "securite" : undefined,
      },
    } as unknown as BoardNode;
    const store = createBoardStore(`ws-agent-card-${reviewId ?? "plain"}`, "C:\\projet", [node]);
    const props = { id: node.id, data: node.data, selected: false } as unknown as NodeProps<BoardNode>;
    await act(async () => {
      root.render(createElement(BoardContext.Provider, { value: store }, createElement(AgentCard, props)));
    });
    await act(async () => {
      await vi.waitFor(() => expect(store.getState().launchedAt.agent1).toBeDefined());
    });
    return store;
  }

  function signalRunning(store: ReturnType<typeof createBoardStore>) {
    act(() => store.setState({ signals: { agent1: { state: "running", at: Date.now() + 1 } } }));
  }

  // Met à jour la carte dans le store puis la re-rend avec sa nouvelle data, comme React Flow le fait en production.
  async function sendPatch(store: ReturnType<typeof createBoardStore>, patch: Partial<BoardNode["data"]>) {
    act(() => store.getState().updateCard("agent1", patch));
    const data = store.getState().nodes[0].data;
    await act(async () => {
      root.render(createElement(BoardContext.Provider, { value: store }, createElement(AgentCard, { id: "agent1", data, selected: false } as unknown as NodeProps<BoardNode>)));
    });
  }

  it("garde l'erreur d'un reviewer quand un signal suivant arrive", async () => {
    const store = await renderRunningCard("rev-1");
    expect(vi.mocked(ptySpawn)).toHaveBeenCalled();
    act(() => store.getState().updateCard("agent1", { status: "error" }));

    signalRunning(store);

    expect(store.getState().nodes[0].data.status).toBe("error");
  });

  it("marque la fin sans erreur du processus, sans la confondre avec une erreur", async () => {
    const store = await renderRunningCard("rev-1");
    const onExit = vi.mocked(onPtyExit).mock.calls[0][1];

    act(() => onExit(0));

    expect(store.getState().nodes[0].data).toMatchObject({ status: "idle", exitedAt: expect.any(Number) });
  });

  it("efface l'exitedAt de la session précédente au relancement", async () => {
    const store = await renderAgent({ exitedAt: 1000 });

    await vi.waitFor(() => expect(vi.mocked(ptySpawn)).toHaveBeenCalledTimes(1));
    expect(store.getState().nodes[0].data.exitedAt).toBeUndefined();
  });

  it("reprend le statut du signal pour une carte hors review, même après une erreur", async () => {
    const store = await renderRunningCard();
    act(() => store.getState().updateCard("agent1", { status: "error" }));

    signalRunning(store);

    expect(store.getState().nodes[0].data.status).toBe("running");
  });

  // Rend une carte agent sans attendre son lancement : seules ses props visuelles comptent ici.
  // Avec onPaneClick, la carte est enveloppée d'un div qui joue le rôle du pane (onClick de React Flow).
  async function renderAgent(data: Record<string, unknown>, onPaneClick?: () => void) {
    const node = {
      id: "agent2",
      type: "agent",
      position: { x: 0, y: 0 },
      data: { title: "Dev", status: "idle", collapsed: false, terminal: { shell: "powershell", preset: "shell", cwd: "C:\\projet" }, ...data },
    } as unknown as BoardNode;
    const store = createBoardStore(`ws-agent-view-${++cardCount}`, "C:\\projet", [node]);
    const props = { id: node.id, data: node.data, selected: false } as unknown as NodeProps<BoardNode>;
    const card = createElement(AgentCard, props);
    await act(async () => {
      root.render(createElement(BoardContext.Provider, { value: store }, onPaneClick ? createElement("div", { onClick: onPaneClick }, card) : card));
    });
    return store;
  }

  it("passe le journal de la personne à ptySpawn", async () => {
    const store = await renderAgent({ personId: "lea-1" });

    await vi.waitFor(() => expect(vi.mocked(ptySpawn)).toHaveBeenCalledTimes(1));
    expect(agentLogPath).toHaveBeenCalledWith(store.getState().workspaceId, "lea-1");
    expect(vi.mocked(ptySpawn).mock.calls[0][6]).toBe("C:\\data\\workspaces\\ws\\logs\\lea-1.log");
  });

  it("ne demande pas de journal pour une carte sans personne", async () => {
    await renderAgent({});

    await vi.waitFor(() => expect(vi.mocked(ptySpawn)).toHaveBeenCalledTimes(1));
    expect(agentLogPath).not.toHaveBeenCalled();
    expect(vi.mocked(ptySpawn).mock.calls[0][6]).toBeUndefined();
  });

  it("lance la carte sans journal si sa résolution échoue", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(agentLogPath).mockRejectedValueOnce(new Error("workspace inconnu"));

    await renderAgent({ personId: "lea-1" });

    await vi.waitFor(() => expect(vi.mocked(ptySpawn)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(ptySpawn).mock.calls[0][6]).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("affiche le prénom recruté (displayName) plutôt que le titre", async () => {
    await renderAgent({ title: "Ancien", displayName: "Léa", personId: "lea-1" });

    expect(container.querySelector(".card-title")?.textContent).toBe("Léa");
  });

  it("affiche le titre d'une carte héritée sans displayName", async () => {
    await renderAgent({ title: "Reviewer" });

    expect(container.querySelector(".card-title")?.textContent).toBe("Reviewer");
  });

  it("affiche une affectation libre sans la ligne d'état, même renseignée", async () => {
    await renderAgent({ assignment: "libre", statusLine: "Relecture du module" });

    expect(container.querySelector(".agent-assignment")?.textContent).toBe("Affectation : libre");
    expect(container.querySelector(".agent-status-line")).toBeNull();
    expect(container.textContent).not.toContain("Relecture du module");
  });

  it("affiche la ligne d'état d'une personne en mission", async () => {
    await renderAgent({ assignment: "en mission", statusLine: "Relecture du module" });

    expect(container.querySelector(".agent-assignment")?.textContent).toBe("Affectation : en mission");
    const line = container.querySelector(".agent-status-line");
    expect(line?.textContent).toBe("Relecture du module");
    expect(line?.getAttribute("title")).toBe("Relecture du module");
  });

  it("affiche la ligne neutre pour une personne en mission sans ligne d'état", async () => {
    await renderAgent({ assignment: "en mission" });

    expect(container.querySelector(".agent-status-line")?.textContent).toBe("Aucune ligne d'état pour l'instant");
  });

  it("n'affiche ni affectation ni ligne d'état sur une carte sans affectation", async () => {
    await renderAgent({ statusLine: "Relecture du module" });

    expect(container.querySelector(".agent-assignment")).toBeNull();
    expect(container.querySelector(".agent-status-line")).toBeNull();
  });

  it("affiche le résultat de test structuré d'un testeur, même libéré", async () => {
    await renderAgent({ assignment: "libre", correction: { reviewId: "r1", role: "testeur" }, testResult: { etat: "non_execute", motif: "commande absente" } });

    const line = container.querySelector("[data-test-etat]");
    expect(line?.textContent).toBe("Test non exécuté : commande absente");
    expect(line?.getAttribute("data-test-etat")).toBe("non_execute");
  });

  it("masque l'ancien résultat de test pendant un nouveau tour en mission", async () => {
    await renderAgent({ assignment: "en mission", correction: { reviewId: "r1", role: "testeur" }, testResult: { etat: "reussi" } });

    expect(container.querySelector("[data-test-etat]")).toBeNull();
    expect(container.textContent).not.toContain("Test réussi");
  });

  it("écrit le prénom dans displayName et title, sans changer personId", async () => {
    const store = await renderAgent({ title: "Léa", displayName: "Léa", personId: "lea-1" });

    act(() => frame.props?.onTitleChange?.("Marc"));

    const data = store.getState().nodes[0].data;
    expect(data.displayName).toBe("Marc");
    expect(data.title).toBe("Marc");
    expect(data.personId).toBe("lea-1");
  });

  it.each([
    ["orchestrateur (orchestrator)", { orchestrator: { reviewId: "r1" } }, "Orchestrateur"],
    ["orchestrateur de correction", { correction: { reviewId: "r1", role: "orchestrateur" } }, "Orchestrateur"],
    ["architecte", { correction: { reviewId: "r1", role: "architecte" } }, "Architecte"],
  ])("affiche un logo de rôle pour %s", async (_label, extra, title) => {
    await renderAgent({ displayName: "Léa", ...extra });

    expect(container.querySelector(`[title="${title}"]`)).not.toBeNull();
    expect(container.textContent).not.toContain("Orchestrateur");
  });

  it.each([
    ["relecteur", { reviewId: "rev-1", reviewer: "securite" }],
    ["dev", { correction: { reviewId: "r1", role: "dev" } }],
  ])("n'affiche aucun logo de rôle pour un %s", async (_label, extra) => {
    await renderAgent({ displayName: "Léa", ...extra });

    expect(container.querySelector(".card-role")).toBeNull();
  });

  it("relance la session par pendingLaunch et soumet le startCommand une fois la reprise prête", async () => {
    const store = await renderRunningCard();
    vi.mocked(ptySpawn).mockClear();

    await sendPatch(store, { pendingLaunch: true, startCommand: "nouveau brief" });

    await vi.waitFor(() => expect(vi.mocked(submitWhenReady)).toHaveBeenCalledWith("agent1#2", "nouveau brief", expect.any(Function), expect.any(Function)));
    expect(vi.mocked(ptySpawn)).toHaveBeenCalledTimes(1);
    expect(store.getState().nodes[0].data.pendingLaunch).toBeUndefined();
    expect(store.getState().nodes[0].data.startCommand).toBeUndefined();
  });

  it("relance la session par pendingLaunch sans soumettre de commande quand il n'y en a pas", async () => {
    const store = await renderRunningCard();
    vi.mocked(ptySpawn).mockClear();
    vi.mocked(submitWhenReady).mockClear();

    await sendPatch(store, { pendingLaunch: true });

    await vi.waitFor(() => expect(vi.mocked(ptySpawn)).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(store.getState().nodes[0].data.pendingLaunch).toBeUndefined());
    expect(submitWhenReady).not.toHaveBeenCalled();
  });

  it("n'affiche pas l'erreur d'une soumission périmée quand la session est relancée entre-temps", async () => {
    const store = await renderRunningCard();
    let failStale!: (err: unknown) => void;
    vi.mocked(submitWhenReady).mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failStale = reject;
        }),
    );

    await sendPatch(store, { pendingLaunch: true, startCommand: "nouveau brief" });
    await vi.waitFor(() => expect(vi.mocked(submitWhenReady)).toHaveBeenCalledWith("agent1#2", "nouveau brief", expect.any(Function), expect.any(Function)));
    // Re-rend avec la donnée vidée par l'effet (comme React Flow), pour que le passage à true relance l'effet.
    await sendPatch(store, {});
    // Seconde relance pendant que la soumission de agent1#2 est en attente : la carte passe sur agent1#3.
    await sendPatch(store, { pendingLaunch: true });
    await vi.waitFor(() => expect(vi.mocked(ptySpawn).mock.calls.map((call) => call[0])).toContain("agent1#3"));

    await act(async () => failStale(new Error("écriture refusée")));

    expect(container.querySelector(".agent-error")).toBeNull();
  });

  it("affiche l'erreur d'une soumission qui échoue sur la session courante", async () => {
    let failSubmit!: (err: unknown) => void;
    vi.mocked(submitWhenReady).mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failSubmit = reject;
        }),
    );

    await renderAgent({ startCommand: "brief" });
    await vi.waitFor(() => expect(vi.mocked(submitWhenReady)).toHaveBeenCalledWith("agent2#1", "brief", expect.any(Function), expect.any(Function)));
    await act(async () => failSubmit(new Error("écriture refusée")));

    expect(container.querySelector(".agent-error")?.textContent).toContain("écriture refusée");
  });

  it("garde le message de fin de processus quand la soumission échoue après la fin de session", async () => {
    let failSubmit!: (err: unknown) => void;
    vi.mocked(submitWhenReady).mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failSubmit = reject;
        }),
    );

    await renderAgent({ startCommand: "brief" });
    await vi.waitFor(() => expect(vi.mocked(submitWhenReady)).toHaveBeenCalledWith("agent2#1", "brief", expect.any(Function), expect.any(Function)));
    // Le processus se termine : sessionRef passe à null.
    const onExit = vi
      .mocked(onPtyExit)
      .mock.calls.filter((call) => call[0] === "agent2#1")
      .pop()?.[1];
    expect(onExit).toBeDefined();
    await act(async () => onExit?.(2));
    await act(async () => failSubmit(new Error("écriture refusée")));

    expect(container.querySelector(".agent-error")?.textContent).toBe("Processus terminé (code 2)");
  });

  it("garde visible l'erreur de spawn d'une relance échouée, même si la soumission précédente échoue ensuite", async () => {
    const store = await renderRunningCard();
    let failStale!: (err: unknown) => void;
    vi.mocked(submitWhenReady).mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failStale = reject;
        }),
    );

    await sendPatch(store, { pendingLaunch: true, startCommand: "nouveau brief" });
    await vi.waitFor(() => expect(vi.mocked(submitWhenReady)).toHaveBeenCalledWith("agent1#2", "nouveau brief", expect.any(Function), expect.any(Function)));
    await sendPatch(store, {});
    vi.mocked(ptySpawn).mockRejectedValueOnce(new Error("spawn refusé"));
    await sendPatch(store, { pendingLaunch: true });
    await vi.waitFor(() => expect(container.querySelector(".agent-error")?.textContent).toContain("spawn refusé"));

    await act(async () => failStale(new Error("écriture refusée")));

    expect(container.querySelector(".agent-error")?.textContent).toBe("Error: spawn refusé");
  });

  // Ouvre le menu radial de la carte par un clic droit sur son cadre (premier enfant du conteneur).
  function rightClickCard() {
    act(() => {
      container.firstElementChild?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
    });
  }

  it("ouvre le menu radial au clic droit, avec le brief et l'historique CLI actifs si la carte a une revue et une personne", async () => {
    await renderAgent({ personId: "lea-1", reviewFolder: "C:\\revues\\r1" });

    rightClickCard();

    const brief = document.body.querySelector('[aria-label="Voir le brief"]');
    const history = document.body.querySelector('[aria-label="Voir l\'historique CLI"]');
    expect(brief?.getAttribute("aria-disabled")).toBeNull();
    expect(history?.getAttribute("aria-disabled")).toBeNull();
  });

  it("grise le brief sans dossier de revue et l'historique sans personne", async () => {
    await renderAgent({});

    rightClickCard();

    expect(document.body.querySelector('[aria-label="Voir le brief"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(document.body.querySelector('[aria-label="Voir l\'historique CLI"]')?.getAttribute("aria-disabled")).toBe("true");
  });

  it("ouvre l'historique CLI depuis le menu radial et ferme le menu", async () => {
    await renderAgent({ personId: "lea-1", displayName: "Léa", reviewFolder: "C:\\revues\\r1" });
    rightClickCard();

    act(() => {
      (document.body.querySelector('[aria-label="Voir l\'historique CLI"]') as HTMLElement).click();
    });

    expect(document.body.querySelector('[data-testid="cli-history-modal"]')?.textContent).toBe("lea-1:Léa");
    expect(document.body.querySelector('[aria-label="Voir le brief"]')).toBeNull();
  });

  it("stoppe le clic droit issu du menu radial sans le laisser remonter jusqu'au pane", async () => {
    await renderAgent({ personId: "lea-1", reviewFolder: "C:\\revues\\r1" });
    rightClickCard();
    const paneListener = vi.fn();
    document.addEventListener("contextmenu", paneListener);

    act(() => {
      (document.body.querySelector('[aria-label="Voir le brief"]') as HTMLElement).dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });

    document.removeEventListener("contextmenu", paneListener);
    expect(paneListener).not.toHaveBeenCalled();
  });

  it("ne fait pas remonter au pane le clic sur une entrée du menu radial", async () => {
    const onPaneClick = vi.fn();
    await renderAgent({ personId: "lea-1", displayName: "Léa", reviewFolder: "C:\\revues\\r1" }, onPaneClick);
    act(() => {
      container.firstElementChild?.firstElementChild?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }),
      );
    });

    act(() => {
      (document.body.querySelector('[aria-label="Voir l\'historique CLI"]') as HTMLElement).click();
    });

    expect(document.body.querySelector('[data-testid="cli-history-modal"]')).not.toBeNull();
    expect(onPaneClick).not.toHaveBeenCalled();
  });
});
