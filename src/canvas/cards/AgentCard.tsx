import { useEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import type { NodeProps } from "@xyflow/react";
import { Compass, Crown, FileText, History, RotateCw, X } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { useBoardApi, useBoardStore, type CardSignalState } from "../boardStore";
import type { BoardNode, CardStatus } from "../types";
import { buildLaunch, type AgentPreset, type TerminalConfig } from "../terminal/launch";
import { onPtyExit, onPtyOutput, ptyKill, ptyResize, ptySpawn, ptyWrite } from "../terminal/ptyBridge";
import { agentLogPath } from "../agentLog";
import { testResultLabel } from "../statusFile";
import { awaitPtyQuiet, markPtyOutput, submitWhenReady } from "../terminal/submit";
import { PROVIDERS, useCliStatus } from "../providers";
import { ConfirmDialog } from "../ConfirmDialog";
import { RadialMenu, type RadialItem } from "../RadialMenu";
import { BriefModal, briefPathOf } from "../modals/BriefModal";
import { CliHistoryModal } from "../modals/CliHistoryModal";
import { CardFrame } from "./CardFrame";

// Un signal ne vaut que s'il est postérieur au dernier lancement de la carte (sinon il vient d'une session passée).
export function statusFromSignal(
  state: CardSignalState | undefined,
  at: number | undefined,
  launchedAt: number | undefined,
): CardStatus | null {
  if (state === undefined || at === undefined) return null;
  if (launchedAt !== undefined && at < launchedAt) return null;
  return state;
}

// Copilot ignore la saisie tant que sa politique de compte charge (texte affiché sans espaces : robuste aux retours à la ligne).
const POLICY_LOADING = "policyisstillloading";

// Écran visible du terminal, espaces retirés.
function screenText(term: Terminal | null): string {
  if (!term) return "";
  const buffer = term.buffer.active;
  let text = "";
  for (let y = 0; y < term.rows; y++) text += buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? "";
  return text.replace(/\s+/g, "").toLowerCase();
}

export function AgentCard({ id, data, selected }: NodeProps<BoardNode>) {
  const updateCard = useBoardStore((s) => s.updateCard);
  const removeCard = useBoardStore((s) => s.removeCard);
  const markCardLaunched = useBoardStore((s) => s.markCardLaunched);
  const signalState = useBoardStore((s) => s.signals[id]?.state);
  const signalAt = useBoardStore((s) => s.signals[id]?.at);
  const launchedAt = useBoardStore((s) => s.launchedAt[id]);
  const boardApi = useBoardApi();
  const folder = useBoardStore((s) => s.folder);
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const config = data.terminal as TerminalConfig;
  // Logo du CLI en en-tête ; « Shell seul » n'a pas de logo.
  const provider = PROVIDERS.find((p) => p.id === config.preset);
  const cliStatus = useCliStatus();
  const [confirmClose, setConfirmClose] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [modal, setModal] = useState<"brief" | "history" | null>(null);

  // Seuls les fournisseurs installés sont proposés ; « Shell seul » est toujours disponible.
  const presetOptions: { value: AgentPreset; label: string }[] = [
    { value: "shell", label: "Shell seul" },
    ...PROVIDERS.filter((p) => cliStatus?.[p.binary]?.installed).map((p) => ({ value: p.id, label: p.label })),
  ];

  // Une carte dont le fournisseur n'est plus installé repasse sur le shell.
  useEffect(() => {
    if (cliStatus && !presetOptions.some((o) => o.value === config.preset)) {
      updateCard(id, { terminal: { ...config, preset: "shell" } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cliStatus]);

  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Identifiant PTY de la session en cours : change à chaque lancement pour ignorer les événements de l'ancienne.
  const sessionRef = useRef<string | null>(null);
  const launchCount = useRef(0);
  // Vrai une fois le lancement initial planifié : une relance par pendingLaunch ne doit pas doubler celui-ci.
  const readyRef = useRef(false);
  const unlistenRef = useRef<Array<() => void>>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Vrai quand la session s'est terminée : seul cas où « Relancer » est proposé.
  const [ended, setEnded] = useState(false);

  const releaseListeners = () => {
    unlistenRef.current.forEach((unlisten) => unlisten());
    unlistenRef.current = [];
  };

  const stop = () => {
    const current = sessionRef.current;
    sessionRef.current = null;
    releaseListeners();
    setRunning(false);
    updateCard(id, { status: "idle" });
    if (current) void ptyKill(current).catch(() => {});
  };

  const launch = async (resume: boolean, cfg: TerminalConfig = config) => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;

    stop();
    setError(null);
    setEnded(false);
    term.reset();
    if (hostRef.current?.offsetParent) fit.fit();

    const session = `${id}#${++launchCount.current}`;
    sessionRef.current = session;
    try {
      unlistenRef.current = [
        await onPtyOutput(session, (bytes) => {
          term.write(bytes);
          markPtyOutput(session);
        }),
        await onPtyExit(session, (code) => {
          if (sessionRef.current !== session) return;
          sessionRef.current = null;
          releaseListeners();
          setRunning(false);
          setEnded(true);
          const failed = code !== null && code !== 0;
          if (failed) {
            updateCard(id, { status: "error" });
            setError(`Processus terminé (code ${code})`);
          } else {
            updateCard(id, { status: "idle", exitedAt: Date.now() });
          }
        }),
      ];
      const node = boardApi.getState().nodes.find((n) => n.id === id)?.data;
      const cwd = node?.workdir ?? folder;
      // Orchestrateur, reviewer ou agent de correction : écriture limitée au dossier de revue (cf. copilotScopeFlags).
      const reviewDir = node?.orchestrator?.reviewFolder ?? node?.reviewFolder;
      const scope = reviewDir
        ? {
            reviewFolder: reviewDir,
            repoFolder: folder,
            shell: node?.correction?.role === "dev",
            orchestrator: Boolean(node?.orchestrator) || node?.correction?.role === "orchestrateur",
          }
        : undefined;
      const spec = await buildLaunch(cfg, resume, scope);
      // Avant ptySpawn : les signaux écrits après ce lancement ont at >= spawnedAt.
      updateCard(id, { spawnedAt: Date.now(), exitedAt: undefined });
      // Journal de la personne (FR-009) : résolu à chaque lancement, sans rien stocker sur la carte. Son échec ne bloque pas le lancement.
      const personId = node?.personId;
      const logPath = personId
        ? await agentLogPath(workspaceId, personId).catch((err: unknown) => {
            console.warn(`Journal de ${personId} indisponible, lancement sans journal.`, err);
            return undefined;
          })
        : undefined;
      await ptySpawn(session, spec, cwd, term.cols, term.rows, { SWARMIFY_CARD_ID: id }, logPath);
      markCardLaunched(id);
      setRunning(true);
      updateCard(id, { status: "running" });
    } catch (err) {
      stop();
      setError(String(err));
      updateCard(id, { status: "error" });
    }
  };

  useEffect(() => {
    const term = new Terminal({
      fontFamily: "Cascadia Mono, Consolas, monospace",
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000,
      theme: { background: "#0c0c08" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current as HTMLDivElement);
    termRef.current = term;
    fitRef.current = fit;

    // Ctrl+C reste l'interruption du programme ; copier/coller passent par Ctrl+Maj+C / Ctrl+Maj+V.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown" || !e.ctrlKey || !e.shiftKey) return true;
      const key = e.key.toLowerCase();
      if (key === "c" && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection());
        return false;
      }
      if (key === "v") {
        void navigator.clipboard.readText().then((text) => term.paste(text));
        return false;
      }
      return true;
    });

    // Molette seule : zoom du canvas. Ctrl+molette : défilement du terminal, sans zoom.
    term.attachCustomWheelEventHandler((e) => {
      if (!e.ctrlKey) {
        e.preventDefault();
        return false;
      }
      e.stopPropagation();
      return true;
    });

    const input = term.onData((data) => {
      const session = sessionRef.current;
      if (session) void ptyWrite(session, data).catch(() => {});
    });

    const observer = new ResizeObserver(() => {
      // Le terminal ne doit pas être refité quand la carte est masquée (hôte sans taille).
      if (!hostRef.current?.offsetParent) return;
      fit.fit();
      const session = sessionRef.current;
      if (session) void ptyResize(session, term.cols, term.rows).catch(() => {});
    });
    observer.observe(hostRef.current as HTMLDivElement);

    return () => {
      observer.disconnect();
      input.dispose();
      const session = sessionRef.current;
      sessionRef.current = null;
      releaseListeners();
      if (session) void ptyKill(session).catch(() => {});
      term.dispose();
    };
    // Le terminal vit avec la carte ; launch/stop lisent la config via leurs arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Écrit la commande de démarrage une fois le CLI calme (son écran d'accueil s'affiche au lancement) et prêt à lire.
  const submitCommand = async (session: string, command: string, since: number) => {
    await awaitPtyQuiet(session, since);
    // Copilot passe en « running » à la prise en compte du prompt : sans ce signal, l'Entrée est renvoyée.
    const taken = (sentAt: number) => {
      const signal = boardApi.getState().signals[id];
      return signal?.state === "running" && signal.at >= sentAt;
    };
    const ready = () => !screenText(termRef.current).includes(POLICY_LOADING);
    // null : fin de session ou relance échouée, l'erreur existante prime ; autre session : relancée, l'erreur est périmée.
    await submitWhenReady(session, command, taken, ready).catch((err) => {
      if (sessionRef.current !== null && sessionRef.current !== session) return;
      setError((prev) => prev ?? String(err));
    });
  };

  // Lancement automatique à la création. Différé d'un tick : StrictMode monte l'effet deux fois en dev, et le
  // nettoyage annule le premier lancement avant qu'il ne démarre un processus orphelin.
  useEffect(() => {
    const command = data.startCommand;
    if (command) updateCard(id, { startCommand: undefined });
    const resume = data.pendingLaunch === true;
    if (resume) updateCard(id, { pendingLaunch: undefined });
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      readyRef.current = true;
      const since = Date.now();
      void launch(resume).then(async () => {
        const session = sessionRef.current;
        if (!command || !session) return;
        await submitCommand(session, command, since);
      });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Orchestrateur ou relecteur réaffecté : la session en cours est remplacée par une reprise. Un startCommand
  // (réaffectation de relecteur) est soumis une fois la reprise prête ; sans lui, seule la reprise a lieu.
  useEffect(() => {
    if (!readyRef.current || !data.pendingLaunch) return;
    const command = data.startCommand;
    updateCard(id, { pendingLaunch: undefined, startCommand: undefined });
    const since = Date.now();
    void launch(true).then(async () => {
      const session = sessionRef.current;
      if (!command || !session) return;
      await submitCommand(session, command, since);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.pendingLaunch]);

  // Pendant une session vivante, le statut suit le dernier signal de la carte. Hors session, pty-exit et stop() gardent la main.
  useEffect(() => {
    if (!running) return;
    const next = statusFromSignal(signalState, signalAt, launchedAt);
    if (next === null) return;
    const current = boardApi.getState().nodes.find((n) => n.id === id)?.data.status;
    // Un reviewer en erreur garde son erreur : le signal suivant ne la réécrit pas (FR-015).
    if (data.reviewId !== undefined && current === "error") return;
    if (current !== next) updateCard(id, { status: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, signalState, signalAt, launchedAt]);

  const closeAgent = () => {
    if (running) setConfirmClose(true);
    else removeCard(id);
  };

  // Logos de rôle : seuls l'orchestrateur et l'architecte en ont un (FR-005).
  const isOrchestrator = Boolean(data.orchestrator) || data.correction?.role === "orchestrateur";
  const isArchitect = data.correction?.role === "architecte";

  // La ligne d'état n'existe que pour une personne en mission : une carte libre garde sa statusLine sans l'afficher.
  const onMission = data.assignment === "en mission";
  const statusLine = data.statusLine?.trim() || "Aucune ligne d'état pour l'instant";
  // Résultat structuré du test : affiché même une fois la carte libérée, puisque la fin du tour libère le testeur.
  const testLabel = testResultLabel(data.testResult);

  const title = data.displayName ?? data.title;
  // briefPathOf ne lit pas le reviewFolder de l'orchestrateur (rangé sous data.orchestrator) : son entrée de brief reste grisée.
  const briefPath = briefPathOf(data);
  const menuItems: RadialItem[] = [
    { id: "brief", label: "Voir le brief", icon: FileText, onSelect: briefPath === undefined ? undefined : () => setModal("brief") },
    { id: "history", label: "Voir l'historique CLI", icon: History, onSelect: data.personId ? () => setModal("history") : undefined },
  ];

  // Le menu est un portail : ses clics remontent l'arbre React jusqu'à la carte puis au tableau.
  const stopPortalEvent = (e: SyntheticEvent) => e.stopPropagation();

  // Les modales et le menu sont des portails : leurs clics droits remontent l'arbre React jusqu'à la carte.
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    setMenuAt({ x: e.clientX, y: e.clientY });
  };

  return (
    <CardFrame
      id={id}
      data={data}
      selected={selected}
      onContextMenu={onContextMenu}
      leading={
        <>
          {provider && <provider.Logo size={14} />}
          {isOrchestrator && (
            <span className="card-role" role="img" aria-label="Orchestrateur" title="Orchestrateur">
              <Crown size={14} aria-hidden="true" />
            </span>
          )}
          {isArchitect && (
            <span className="card-role" role="img" aria-label="Architecte" title="Architecte">
              <Compass size={14} aria-hidden="true" />
            </span>
          )}
        </>
      }
      titleValue={title}
      onTitleChange={(value) => updateCard(id, { title: value, displayName: value })}
      showState
      tint={data.correction?.role === "dev" ? "dev" : undefined}
      headerAction={
        <div className="card-actions">
          <button
            type="button"
            className="nodrag card-refresh"
            aria-label="Recharger la session"
            title="Recharger la session"
            onClick={() => launch(true)}
          >
            <RotateCw size={13} />
          </button>
          <button type="button" className="nodrag card-close" aria-label="Fermer la session" title="Fermer la session" onClick={closeAgent}>
            <X size={12} />
          </button>
        </div>
      }
      linkHandles={Boolean(data.orchestrator)}
    >
      {confirmClose && (
        <ConfirmDialog
          title="Fermer l'agent ?"
          message="La session est en cours. Fermer la carte arrête le processus."
          confirmLabel="Fermer l'agent"
          onConfirm={() => removeCard(id)}
          onCancel={() => setConfirmClose(false)}
        />
      )}
      {menuAt &&
        createPortal(
          <div onClick={stopPortalEvent} onMouseDown={stopPortalEvent} onContextMenu={stopPortalEvent}>
            <RadialMenu x={menuAt.x} y={menuAt.y} items={menuItems} onClose={() => setMenuAt(null)} />
          </div>,
          document.body,
        )}
      {modal === "brief" && briefPath !== undefined && (
        <BriefModal briefPath={briefPath} title={title} onClose={() => setModal(null)} />
      )}
      {modal === "history" && data.personId !== undefined && (
        <CliHistoryModal workspaceId={workspaceId} personId={data.personId} title={title} onClose={() => setModal(null)} />
      )}
      {data.assignment && <p className="agent-assignment">Affectation : {data.assignment}</p>}
      {onMission && (
        <p className="agent-status-line" title={statusLine}>
          {statusLine}
        </p>
      )}
      {!onMission && testLabel && (
        <p
          className="agent-status-line"
          title={testLabel}
          data-test-etat={data.testResult?.etat}
          style={data.testResult?.etat === "echec" ? { color: "var(--danger)" } : undefined}
        >
          {testLabel}
        </p>
      )}
      <div className="agent-toolbar nodrag">
        {!running && (ended || error) && <button type="button" onClick={() => launch(true)}>Relancer</button>}
        {error && <span className="agent-error">{error}</span>}
      </div>
      <div ref={hostRef} className="nodrag terminal-host" />
    </CardFrame>
  );
}
