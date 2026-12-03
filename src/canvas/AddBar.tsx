import { Panel, useReactFlow, type XYPosition } from "@xyflow/react";
import { Bot, CircleDot, Download, GitPullRequest, Image as ImageIcon, Kanban, LayoutGrid, LayoutList, StickyNote, Upload, Users } from "lucide-react";
import { useBoardApi, useBoardStore } from "./boardStore";
import { DEFAULT_GROUP_SIZE } from "./groups/groupOps";
import { detectGithubRepo } from "./github/githubApi";
import { exportBoard, importBoard } from "./persistence";
import { useImportNotice } from "./ImportNotice";
import { useReorganizeWorkspace } from "./useReorganizeWorkspace";
import type { CardType, GithubKind } from "./types";

// Moitié de la taille par défaut d'une carte : la carte est centrée sur la vue.
const HALF_CARD = { x: 140, y: 100 };

function reportError(err: unknown) {
  console.error(err);
  window.alert(err instanceof Error ? err.message : String(err));
}

export function AddBar({ onGroup, onImage }: { onGroup: (position: XYPosition) => void; onImage: () => void }) {
  const store = useBoardApi();
  const { screenToFlowPosition } = useReactFlow();
  const addCard = useBoardStore((s) => s.addCard);
  const addGithubCard = useBoardStore((s) => s.addGithubCard);
  const folder = useBoardStore((s) => s.folder);
  const issuesPresent = useBoardStore((s) => s.nodes.some((n) => n.type === "issues"));
  const pullsPresent = useBoardStore((s) => s.nodes.some((n) => n.type === "pulls"));
  const reorganize = useReorganizeWorkspace();
  const issuesLabel = issuesPresent ? "Issues GitHub déjà présentes sur ce board" : "Ajouter les issues GitHub";
  const pullsLabel = pullsPresent ? "Pull requests GitHub déjà présentes sur ce board" : "Ajouter les pull requests GitHub";

  const add = (type: CardType) => {
    const center = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    addCard(type, { x: center.x - HALF_CARD.x, y: center.y - HALF_CARD.y });
  };

  const addGithubList = async (kind: GithubKind) => {
    const center = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const position = { x: center.x - HALF_CARD.x, y: center.y - HALF_CARD.y };
    const repo = await detectGithubRepo(folder).catch(() => null);
    const id = addGithubCard(kind, repo, position);
    if (id === null) {
      useImportNotice.getState().show([kind === "issues" ? "Issues GitHub déjà présentes sur ce board." : "Pull requests GitHub déjà présentes sur ce board."]);
    }
  };

  const addGroup = () => {
    const center = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    onGroup({
      x: center.x - DEFAULT_GROUP_SIZE.width / 2,
      y: center.y - DEFAULT_GROUP_SIZE.height / 2,
    });
  };

  return (
    <Panel position="center-right" className="add-bar">
      <button type="button" aria-label="Ajouter une note" title="Ajouter une note" onClick={() => add("note")}>
        <StickyNote size={18} />
      </button>
      <button type="button" aria-label="Ajouter un kanban" title="Ajouter un kanban" onClick={() => add("kanban")}>
        <Kanban size={18} />
      </button>
      <button type="button" aria-label="Ajouter un agent" title="Ajouter un agent" onClick={() => add("agent")}>
        <Bot size={18} />
      </button>
      <button type="button" aria-label="Ajouter le panneau des agents" title="Ajouter le panneau des agents" onClick={() => add("agents-panel")}>
        <LayoutList size={18} />
      </button>
      <button type="button" aria-label={issuesLabel} title={issuesLabel} disabled={issuesPresent} onClick={() => void addGithubList("issues")}>
        <CircleDot size={18} />
      </button>
      <button type="button" aria-label={pullsLabel} title={pullsLabel} disabled={pullsPresent} onClick={() => void addGithubList("pulls")}>
        <GitPullRequest size={18} />
      </button>
      <button type="button" aria-label="Ajouter un groupe" title="Ajouter un groupe" onClick={addGroup}>
        <Users size={18} />
      </button>
      <button type="button" aria-label="Ajouter une image" title="Ajouter une image" onClick={onImage}>
        <ImageIcon size={18} />
      </button>
      <button type="button" aria-label="Réorganiser le workspace" title="Réorganiser le workspace" onClick={() => reorganize()}>
        <LayoutGrid size={18} />
      </button>
      <button type="button" aria-label="Exporter le board" title="Exporter le board" onClick={() => exportBoard(store).catch(reportError)}>
        <Download size={18} />
      </button>
      <button type="button" aria-label="Importer un board" title="Importer un board" onClick={() => importBoard(store).catch(reportError)}>
        <Upload size={18} />
      </button>
    </Panel>
  );
}
