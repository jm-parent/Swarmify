import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type NodeProps,
  type NodeTypes,
  type XYPosition,
} from "@xyflow/react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Bot,
  CircleDot,
  GitPullRequest,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  LayoutGrid,
  LayoutList,
  Network,
  StickyNote,
  Users,
} from "lucide-react";
import "@xyflow/react/dist/style.css";
import { useBoardApi, useBoardStore, type BoardStore } from "./boardStore";
import { useWorkspaceStore } from "../workspaces/workspaceStore";
import {
  basename,
  errorMessage,
  IMAGE_DIALOG_FILTERS,
  duplicateImageAsset,
  importImageAsset,
  importImageFiles,
  type ImportedImage,
} from "./images";
import { importClipboardImage } from "./clipboardImage";
import { dismissReviewReports, hideRetiredReportNodes } from "./persistence";
import { useImportNotice } from "./ImportNotice";
import { FIT_PADDING_PX, MAX_ZOOM, MIN_ZOOM } from "./zoom";
import { ZoomBar } from "./ZoomBar";
import { useReorganizeWorkspace } from "./useReorganizeWorkspace";
import { viewHistory } from "./viewHistory";
import { AddBar } from "./AddBar";
import { ChatBar } from "../chat/ChatBar";
import { withFlip } from "./animations/flip";
import { animateOut, nodeElements } from "./animations/groupMotion";
import { DeleteGroupConfirm } from "./groups/DeleteGroupConfirm";
import { countMembers } from "./groups/groupOps";
import type { BoardNode, GithubKind } from "./types";
import { GroupComposer } from "./GroupComposer";
import { ProviderRail } from "./ProviderRail";
import { ImportNotice } from "./ImportNotice";
import { RadialMenu, type RadialItem } from "./RadialMenu";
import { NoteCard } from "./cards/NoteCard";
import { KanbanCard } from "./cards/KanbanCard";
import { AgentCard } from "./cards/AgentCard";
import { ImageCard } from "./cards/ImageCard";
import { GroupCard } from "./cards/GroupCard";
import { GithubListCard } from "./github/GithubListCard";
import { detectGithubRepo } from "./github/githubApi";
import { AgentsPanelCard } from "./agentsPanel/AgentsPanelCard";
import { SupervisionBanner } from "./supervision/SupervisionBanner";
import { DashboardPanel } from "./dashboard/DashboardPanel";
import { useDashboardStore } from "./dashboard/dashboardStore";
import { useCardSignals } from "./supervision/useCardSignals";
import { useCorrectionRecords } from "./supervision/useCorrectionRecords";
import { PieuvreLayer } from "./PieuvreLayer";
import { reviewIdsOrchestrateurs } from "./PieuvreView";
import { liensOrchestrateurs } from "./reviews/orchestratorLinks";

function IssuesCard(props: NodeProps<BoardNode>) {
  return <GithubListCard {...props} kind="issues" />;
}

function PullsCard(props: NodeProps<BoardNode>) {
  return <GithubListCard {...props} kind="pulls" />;
}

const nodeTypes = {
  note: NoteCard,
  kanban: KanbanCard,
  agent: AgentCard,
  image: ImageCard,
  group: GroupCard,
  "agents-panel": AgentsPanelCard,
  issues: IssuesCard,
  pulls: PullsCard,
} satisfies NodeTypes;

// Nœuds qui disparaissent avec la sélection. Sans withAgents, les agents d'un cadre supprimé sont libérés (FR-012) ; avec, ils disparaissent aussi.
function vanishingIds(nodes: BoardNode[], withAgents = false): string[] {
  const groups = new Set(nodes.filter((n) => n.type === "group" && n.selected).map((n) => n.id));
  const inSelectedGroup = (n: BoardNode) => n.parentId !== undefined && groups.has(n.parentId);
  return nodes
    .filter((n) => (withAgents ? n.selected || (n.type === "agent" && inSelectedGroup(n)) : n.selected && !inSelectedGroup(n)))
    .map((n) => n.id);
}

// Nombre d'agents rattachés aux cadres sélectionnés : leur sort doit être demandé avant la suppression.
function selectedGroupMembers(nodes: BoardNode[]): number {
  return nodes
    .filter((n) => n.type === "group" && n.selected)
    .reduce((sum, group) => sum + countMembers(nodes, group.id).total, 0);
}

// Les cartes de rapport suivent leur groupe : `origins` garde la dernière position vue de chaque groupe glissé.
function followGroupReports(
  store: BoardStore,
  origins: Map<string, XYPosition>,
  groups: BoardNode[],
  skip: ReadonlySet<string>,
) {
  for (const node of groups) {
    const origin = origins.get(node.id);
    if (!origin) continue;
    const delta = { x: node.position.x - origin.x, y: node.position.y - origin.y };
    if (delta.x === 0 && delta.y === 0) continue;
    origins.set(node.id, { ...node.position });
    store.getState().moveReportCards(node.id, delta, skip);
  }
}

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

// Décalage horizontal entre les images importées ensemble, pour qu'elles ne se superposent pas.
const IMPORT_SPACING = 500;

function spreadPositions(origin: XYPosition, count: number): XYPosition[] {
  return Array.from({ length: count }, (_, i) => ({ x: origin.x + i * IMPORT_SPACING, y: origin.y }));
}

function showImportErrors(errors: string[]) {
  if (errors.length > 0) useImportNotice.getState().show(errors);
}

// Tous les boards ouverts restent montés (display: none) : leurs écouteurs globaux ne doivent agir que sur le board actif.
function isActiveBoard(store: BoardStore): boolean {
  return useWorkspaceStore.getState().activeId === store.getState().workspaceId;
}

// Après un collage, chaque image reçoit sa propre copie en arrière-plan. La carte pointe déjà sur le fichier d'origine
// et le patch n'ajoute aucun point d'annulation. Seuls les états encore sur le fichier d'origine sont mis à jour : une carte
// supprimée ou une image remplacée entre-temps n'est pas touchée.
function duplicatePastedImages(store: BoardStore, ids: string[]) {
  for (const id of ids) {
    const original = store.getState().nodes.find((n) => n.id === id)?.data.image;
    if (!original) continue;
    void duplicateImageAsset(store.getState().workspaceId, original.file)
      .then((copy) => {
        store.getState().patchImageAsset(id, original.file, {
          ...original,
          file: copy.file,
          format: copy.format,
          bytes: copy.bytes,
          width: copy.width,
          height: copy.height,
        });
      })
      .catch((err: unknown) => showImportErrors([`Copie du collage impossible : ${errorMessage(err)}`]));
  }
}

const GITHUB_NAME: Record<GithubKind, string> = { issues: "Issues", pulls: "Pull requests" };

// Un dépôt non détecté crée quand même le module, qui demande alors le dépôt à saisir.
async function addGithubListCard(store: BoardStore, kind: GithubKind, at: XYPosition): Promise<void> {
  const repo = await detectGithubRepo(store.getState().folder).catch((err: unknown) => {
    console.error("Détection du dépôt GitHub impossible :", err);
    return null;
  });
  const id = store.getState().addGithubCard(kind, repo, at);
  if (id === null) useImportNotice.getState().show([`Le module ${GITHUB_NAME[kind]} est déjà présent sur ce board.`]);
}

function importFiles(store: BoardStore, paths: string[], origin: XYPosition): Promise<void> {
  return importImageFiles(store, paths, spreadPositions(origin, paths.length)).then(
    showImportErrors,
    (err: unknown) => showImportErrors([errorMessage(err)]),
  );
}

// Les cartes choisies au sélecteur sont centrées sur le centre de la vue : la taille n'est connue qu'après mesure.
async function importPickedFiles(store: BoardStore, paths: string[], centre: XYPosition): Promise<string[]> {
  const origins = spreadPositions(centre, paths.length);
  const errors: string[] = [];
  for (const [index, path] of paths.entries()) {
    try {
      const { asset, size } = await importImageAsset(store.getState().workspaceId, path);
      const origin = origins[index];
      store
        .getState()
        .addImageCard(asset, { x: origin.x - size.width / 2, y: origin.y - size.height / 2 }, size);
    } catch (err) {
      errors.push(`${basename(path)} : ${errorMessage(err)}`);
    }
  }
  return errors;
}

// Annuler le sélecteur renvoie null : rien à faire.
async function pickImageFiles(store: BoardStore, centre: XYPosition): Promise<void> {
  try {
    const paths = await open({ multiple: true, filters: IMAGE_DIALOG_FILTERS });
    if (!paths || paths.length === 0) return;
    showImportErrors(await importPickedFiles(store, paths, centre));
  } catch (err) {
    showImportErrors([errorMessage(err)]);
  }
}

export function Board({ onOpenHistory }: { onOpenHistory?: () => void }) {
  return (
    <ReactFlowProvider>
      <BoardCanvas onOpenHistory={onOpenHistory} />
    </ReactFlowProvider>
  );
}

function BoardCanvas({ onOpenHistory }: { onOpenHistory?: () => void }) {
  const store = useBoardApi();
  useCardSignals();
  // Hook unique par canevas : la bannière et la pieuvre partagent ces enregistrements.
  const correctionRecords = useCorrectionRecords();
  const nodes = useBoardStore((s) => s.nodes);
  const hasOrchestrateur = reviewIdsOrchestrateurs(nodes).length > 0;
  // Les cartes rapport restent dans le store (dispatch) mais ne sont pas rendues.
  const visibleNodes = useMemo(() => hideRetiredReportNodes(nodes), [nodes]);
  const liens = useMemo(() => liensOrchestrateurs(visibleNodes), [visibleNodes]);
  const groupTitles = useMemo(
    () => new Map<string, string>(nodes.filter((n) => n.type === "group").map((n) => [n.id, n.data.title])),
    [nodes],
  );
  const onNodesChange = useBoardStore((s) => s.onNodesChange);
  const checkpoint = useBoardStore((s) => s.checkpoint);
  const groupOrigins = useRef(new Map<string, XYPosition>());
  const workspaceId = useBoardStore((s) => s.workspaceId);
  const [spacePressed, setSpacePressed] = useState(false);
  // Les boards restent montés : la vue mémorisée ne doit pas passer d'un workspace à l'autre.
  const isActive = useWorkspaceStore((s) => s.activeId === workspaceId);
  useEffect(() => {
    if (isActive) viewHistory.getState().clear();
  }, [isActive]);
  const reorganize = useReorganizeWorkspace();
  const [menu, setMenu] = useState<{ x: number; y: number; flow: XYPosition } | null>(null);
  const [highlightType, setHighlightType] = useState<string | null>(null);
  const [composerAt, setComposerAt] = useState<XYPosition | null>(null);
  const [pieuvreOuverte, setPieuvreOuverte] = useState(false);
  // Une revue qui démarre ouvre la pieuvre. Les revues déjà en cours au premier passage ne la rouvrent pas.
  const revuesVues = useRef<Set<string> | null>(null);
  useEffect(() => {
    const enCours = nodes.flatMap((n) => (n.type === "pr-report" && n.data.review?.state === "running" ? [n.data.review.reviewId] : []));
    const vues = revuesVues.current;
    if (!vues) {
      revuesVues.current = new Set(enCours);
      return;
    }
    const nouvelle = enCours.some((id) => !vues.has(id));
    enCours.forEach((id) => vues.add(id));
    if (nouvelle) setPieuvreOuverte(true);
  }, [nodes]);
  // Sans orchestrateur, la pieuvre se referme : elle ne doit pas reapparaitre seule au retour d'un orchestrateur.
  useEffect(() => {
    if (!hasOrchestrateur) setPieuvreOuverte(false);
  }, [hasOrchestrateur]);
  // Nombre d'agents des cadres sélectionnés, quand la touche Suppr doit demander leur sort.
  const [deletePrompt, setDeletePrompt] = useState<number | null>(null);
  const deleteSelection = useCallback(
    (withAgents: boolean) => {
      const { nodes, workspaceId } = store.getState();
      dismissReviewReports(workspaceId, nodes.filter((n) => n.selected && n.type === "pr-report"));
      animateOut(nodeElements(vanishingIds(nodes, withAgents)), () => store.getState().deleteSelected(withAgents));
    },
    [store],
  );
  const { screenToFlowPosition } = useReactFlow();
  const closeMenu = useCallback(() => {
    setMenu(null);
    setHighlightType(null);
  }, []);
  const pasteImageBusy = useRef(false);
  // Le centre de la vue est lu à l'ouverture : la carte image apparaît là où l'utilisateur regarde.
  const openImagePicker = useCallback(
    () => void pickImageFiles(store, screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })),
    [screenToFlowPosition, store],
  );

  // Priorité R12 : des cartes copiées passent avant l'image système, collage synchrone (le presse-papiers OS n'est pas lu).
  // Sans carte copiée, une image du presse-papiers système est importée au centre de la vue. Un Ctrl+V maintenu
  // ou un import déjà en cours ne relance pas l'encodage.
  const pasteFromClipboard = useCallback(
    async (isRepeat: boolean) => {
      if (store.getState().clipboard.length > 0) {
        duplicatePastedImages(store, store.getState().paste());
        return;
      }
      if (isRepeat || pasteImageBusy.current) return;
      pasteImageBusy.current = true;
      try {
        const imported: ImportedImage | null = await importClipboardImage(store.getState().workspaceId);
        if (!imported) return;
        const center = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
        const { width, height } = imported.size;
        store.getState().addImageCard(
          imported.asset,
          { x: center.x - width / 2, y: center.y - height / 2 },
          imported.size,
        );
      } catch (err) {
        showImportErrors([errorMessage(err)]);
      } finally {
        pasteImageBusy.current = false;
      }
    },
    [screenToFlowPosition, store],
  );

  // Les fichiers déposés depuis l'Explorateur arrivent en pixels physiques, relatifs à la fenêtre.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type !== "drop" || !isActiveBoard(store)) return;
        const ratio = window.devicePixelRatio;
        const origin = screenToFlowPosition({ x: payload.position.x / ratio, y: payload.position.y / ratio });
        void importFiles(store, payload.paths, origin);
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((err: unknown) => console.error("Écoute du glisser-déposer impossible :", err));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [screenToFlowPosition, store]);

  const menuItems = useMemo<RadialItem[]>(() => {
    if (!menu) return [];
    const at = menu.flow;
    // Sans onSelect, RadialMenu désactive le bouton : un module déjà présent ne peut pas être ajouté une seconde fois.
    const hasIssues = nodes.some((n) => n.type === "issues");
    const hasPulls = nodes.some((n) => n.type === "pulls");
    return [
      { id: "agent", label: "Agent", icon: Bot, onSelect: () => store.getState().addCard("agent", at) },
      {
        id: "agents-panel",
        label: "Panneau des agents",
        icon: LayoutList,
        onSelect: () => store.getState().addCard("agents-panel", at),
      },
      { id: "note", label: "Note", icon: StickyNote, onSelect: () => store.getState().addCard("note", at) },
      {
        id: "issues",
        label: hasIssues ? `${GITHUB_NAME.issues} (déjà présent)` : GITHUB_NAME.issues,
        icon: CircleDot,
        onSelect: hasIssues ? undefined : () => void addGithubListCard(store, "issues", at),
        highlight: "issues",
      },
      {
        id: "pulls",
        label: hasPulls ? `${GITHUB_NAME.pulls} (déjà présent)` : GITHUB_NAME.pulls,
        icon: GitPullRequest,
        onSelect: hasPulls ? undefined : () => void addGithubListCard(store, "pulls", at),
        highlight: "pulls",
      },
      { id: "group", label: "Groupe", icon: Users, onSelect: () => setComposerAt(at) },
      { id: "reorganize", label: "Réorganiser", icon: LayoutGrid, onSelect: () => void reorganize() },
      { id: "image", label: "Image", icon: ImageIcon, onSelect: openImagePicker },
    ];
  }, [menu, nodes, openImagePicker, reorganize, screenToFlowPosition, store]);

  const moreItems = useMemo<RadialItem[]>(
    () => [
      ...(onOpenHistory
        ? [{ id: "history", label: "Historique du chat", icon: History, onSelect: onOpenHistory }]
        : []),
      {
        id: "dashboard",
        label: "Tableau de bord",
        icon: LayoutDashboard,
        onSelect: () => useDashboardStore.getState().setOpen(true),
      },
      // Sans onSelect, RadialMenu désactive le bouton : pas de pieuvre sans orchestrateur sur le canevas.
      hasOrchestrateur
        ? { id: "pieuvre", label: "Pieuvre", icon: Network, onSelect: () => setPieuvreOuverte(true) }
        : { id: "pieuvre", label: "Pieuvre (aucun orchestrateur)", icon: Network, onSelect: undefined },
    ],
    [hasOrchestrateur, onOpenHistory],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Space sur le bouton Supprimer / Remplacer d'une carte manquante l'active au lieu de déclencher le pan.
      if (e.code === "Space" && e.target instanceof HTMLButtonElement && e.target.closest(".image-missing")) return;
      // Pieuvre ouverte en plein écran : le clavier ne touche pas au canevas situé dessous ; Échap ferme l'overlay,
      // même si le focus est dans son sélecteur de PR (d'où le passage avant la garde isEditable).
      if (pieuvreOuverte && isActiveBoard(store)) {
        if (e.key === "Escape") {
          setPieuvreOuverte(false);
          e.preventDefault();
        }
        return;
      }
      if (isEditable(e.target) || !isActiveBoard(store)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
      } else if (mod && key === "c") {
        store.getState().copySelected();
      } else if (mod && key === "v") {
        void pasteFromClipboard(e.repeat);
      } else if (mod && (key === "y" || (key === "z" && e.shiftKey))) {
        store.getState().redo();
      } else if (mod && key === "z") {
        store.getState().undo();
      } else if (e.key === "Delete") {
        const members = selectedGroupMembers(store.getState().nodes);
        if (members > 0) setDeletePrompt(members);
        else deleteSelection(false);
      } else if (e.key === "Escape") {
        store.getState().clearSelection();
      } else {
        return;
      }
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [deleteSelection, pasteFromClipboard, pieuvreOuverte, store]);

  return (
    <ReactFlow
      className={highlightType ? `radial-highlight-${highlightType}` : undefined}
      nodes={visibleNodes}
      edges={liens}
      nodesFocusable={false}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStart={(_event, _node, dragged) => {
        checkpoint();
        groupOrigins.current = new Map(
          dragged.filter((n) => n.type === "group").map((n): [string, XYPosition] => [n.id, { ...n.position }]),
        );
      }}
      onNodeDrag={(_event, node, dragged) => {
        if (node.type === "agent") store.getState().updateDropPreview(node.id);
        // React Flow déplace déjà les nœuds sélectionnés (cartes de rapport incluses) : pas de double déplacement.
        followGroupReports(store, groupOrigins.current, dragged, new Set(dragged.map((n) => n.id)));
      }}
      onNodeDragStop={(_event, _node, draggedNodes) => {
        withFlip(() =>
          store.getState().settleMembership(draggedNodes.filter((n) => n.type === "agent").map((n) => n.id)),
        );
        // Le rangement peut déplacer le groupe au dépôt, sans passer par onNodeDrag.
        const groups = store.getState().nodes.filter((n) => groupOrigins.current.has(n.id));
        followGroupReports(store, groupOrigins.current, groups, new Set());
        groupOrigins.current.clear();
      }}
      deleteKeyCode={null}
      minZoom={MIN_ZOOM}
      maxZoom={MAX_ZOOM}
      fitView
      fitViewOptions={{ padding: FIT_PADDING_PX }}
      selectionOnDrag={!spacePressed}
      panOnDrag={spacePressed ? true : [1]}
      proOptions={{ hideAttribution: true }}
      onPaneContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, flow: screenToFlowPosition({ x: e.clientX, y: e.clientY }) });
      }}
    >
      <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} color="#46463c" />
      <AddBar onGroup={setComposerAt} onImage={openImagePicker} />
      <ZoomBar />
      <ChatBar openImagePicker={openImagePicker} />
      <ProviderRail />
      <SupervisionBanner correctionRecords={correctionRecords} />
      {isActive && <DashboardPanel workspaceId={workspaceId} groupTitles={groupTitles} />}
      {isActive && pieuvreOuverte && hasOrchestrateur && (
        <PieuvreLayer cartes={nodes} records={correctionRecords.records} onClose={() => setPieuvreOuverte(false)} />
      )}
      <ImportNotice />
      {menu && (
        <RadialMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          moreItems={moreItems}
          onClose={closeMenu}
          onHighlight={setHighlightType}
        />
      )}
      {composerAt && <GroupComposer position={composerAt} onClose={() => setComposerAt(null)} />}
      {deletePrompt !== null && (
        <DeleteGroupConfirm
          count={deletePrompt}
          onKeepAgents={() => {
            setDeletePrompt(null);
            deleteSelection(false);
          }}
          onDeleteAgents={() => {
            setDeletePrompt(null);
            deleteSelection(true);
          }}
          onCancel={() => setDeletePrompt(null)}
        />
      )}
    </ReactFlow>
  );
}
