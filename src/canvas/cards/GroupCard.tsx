import type { NodeProps } from "@xyflow/react";
import { Handle, NodeResizeControl, Position } from "@xyflow/react";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { Bot, LayoutGrid, Trash2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { withFlip } from "../animations/flip";
import { animateOut, nodeElements, playGroupIntro, takeFreshGroup } from "../animations/groupMotion";
import { useBoardApi, useBoardStore } from "../boardStore";
import { DeleteGroupConfirm } from "../groups/DeleteGroupConfirm";
import { countMembers, GROUP_ROLES, GroupError, minimumGroupSize, type GroupCount } from "../groups/groupOps";
import { RadialMenu, type RadialItem } from "../RadialMenu";
import type { BoardNode, GroupRole } from "../types";

const NO_MEMBERS: GroupCount = { total: 0, active: 0 };
const NO_SIZE = { width: 0, height: 0 };

export const ROLE_LABELS: Record<GroupRole, string> = {
  frontend: "Frontend",
  backend: "Backend",
  testers: "Testers",
  reviewers: "Reviewers",
  design: "Design",
  docs: "Docs",
  security: "Security",
  general: "General",
};

// « 7 · 3 actifs » ; singulier pour 0 et 1 actif (FR-009).
function formatCount({ total, active }: GroupCount): string {
  return `${total} · ${active} ${active <= 1 ? "actif" : "actifs"}`;
}

// Cadre d'un groupe : la bordure porte la couleur du rôle, le nom est affiché sur le trait (DESIGN.md, « Cadre de groupe »).
export function GroupCard({ id, data, selected }: NodeProps<BoardNode>) {
  const checkpoint = useBoardStore((s) => s.checkpoint);
  const renameGroup = useBoardStore((s) => s.renameGroup);
  const setGroupRole = useBoardStore((s) => s.setGroupRole);
  const resizeGroup = useBoardStore((s) => s.resizeGroup);
  const removeCard = useBoardStore((s) => s.removeCard);
  const arrangeGroup = useBoardStore((s) => s.arrangeGroup);
  // Le cadre peut disparaître pendant qu'on lit le compteur (suppression en cours) : on ne lève pas d'erreur.
  const count = useBoardStore(
    useShallow((s) => (s.nodes.some((n) => n.id === id) ? countMembers(s.nodes, id) : NO_MEMBERS)),
  );
  // Borne du redimensionnement : la boîte des membres, jamais sous la taille minimale (FR-008).
  const minSize = useBoardStore(
    useShallow((s) => (s.nodes.some((n) => n.id === id) ? minimumGroupSize(s.nodes, id) : NO_SIZE)),
  );
  const [draft, setDraft] = useState(data.title);
  const cancelled = useRef(false);
  const resizing = useRef(false);
  const addNewAgentToGroup = useBoardStore((s) => s.addNewAgentToGroup);
  const dropRect = useBoardStore((s) => (s.dropPreview?.groupId === id ? s.dropPreview.rect : null));
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const store = useBoardApi();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteGroupOnly = () => animateOut(nodeElements([id]), () => removeCard(id));
  const deleteGroupWithAgents = () => {
    const agentIds = store.getState().nodes.filter((n) => n.parentId === id).map((n) => n.id);
    animateOut(nodeElements([id, ...agentIds]), () => removeCard(id, true));
  };
  const requestDelete = () => (count.total > 0 ? setConfirmDelete(true) : deleteGroupOnly());
  const menuItems: RadialItem[] = [
    { id: "agent", label: "Ajouter un agent", icon: Bot, onSelect: () => withFlip(() => addNewAgentToGroup(id)) },
    { id: "arrange", label: "Réarranger", icon: LayoutGrid, onSelect: () => withFlip(() => arrangeGroup(id)) },
    { id: "delete", label: "Supprimer le groupe", icon: Trash2, onSelect: requestDelete },
  ];

  const frameRef = useRef<HTMLDivElement>(null);
  const traceRef = useRef<SVGRectElement>(null);

  // Groupe créé dans cette session : la bordure se trace, puis les agents apparaissent un à un.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const frame = frameRef.current;
      const trace = traceRef.current;
      if (!takeFreshGroup(id) || !frame || !trace) return;
      const agentIds = store.getState().nodes.filter((n) => n.parentId === id).map((n) => n.id);
      playGroupIntro(frame, trace, nodeElements(agentIds));
    });
    return () => cancelAnimationFrame(raf);
  }, [id]);

  useEffect(() => setDraft(data.title), [data.title]);

  // Un nom vide est refusé par le store : l'ancien nom est rétabli (FR-003).
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(data.title);
      return;
    }
    try {
      renameGroup(id, draft);
    } catch (err) {
      if (!(err instanceof GroupError)) throw err;
      setDraft(data.title);
    }
  };

  const role = data.group?.role ?? "general";

  // Le menu est un portail : ses événements remontent l'arbre React jusqu'au groupe puis au tableau.
  const stopPortalEvent = (e: SyntheticEvent) => e.stopPropagation();

  // Même garde que AgentCard : un clic droit issu du portail ne rouvre pas le menu.
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    setMenuAt({ x: e.clientX, y: e.clientY });
  };

  return (
    <div
      ref={frameRef}
      className={`group-frame${selected ? " selected" : ""}${count.active > 0 ? " active" : ""}`}
      data-role={role}
      style={{ "--beam-duration": `${Math.max(0.8, 4 / Math.max(1, count.active))}s` } as CSSProperties}
      onContextMenu={onContextMenu}
    >
      {confirmDelete && (
        <DeleteGroupConfirm
          count={count.total}
          onKeepAgents={() => {
            setConfirmDelete(false);
            deleteGroupOnly();
          }}
          onDeleteAgents={() => {
            setConfirmDelete(false);
            deleteGroupWithAgents();
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
      <svg className="group-trace" aria-hidden="true">
        <rect ref={traceRef} x="0.75" y="0.75" width="100%" height="100%" rx="8" pathLength={1} />
      </svg>
      <Handle id="gauche" type="target" position={Position.Left} isConnectable={false} className="group-link-handle" />
      <Handle id="droite" type="target" position={Position.Right} isConnectable={false} className="group-link-handle" />
      <div className="group-header">
        <span className="group-dot" aria-hidden="true" />
        <input
          className="nodrag group-name"
          aria-label="Nom du groupe"
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              cancelled.current = true;
              e.currentTarget.blur();
            }
          }}
        />
        <span className="group-count">{formatCount(count)}</span>
        <select
          className="nodrag group-role"
          aria-label="Rôle du groupe"
          value={role}
          onChange={(e) => setGroupRole(id, e.currentTarget.value as GroupRole)}
        >
          {GROUP_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="group-actions">
        <button
          type="button"
          className="nodrag group-arrange"
          aria-label="Réarranger les agents du groupe"
          title="Réarranger les agents du groupe"
          onClick={() => withFlip(() => arrangeGroup(id))}
        >
          <LayoutGrid size={12} />
        </button>
        <button
          type="button"
          className="nodrag card-close group-close"
          aria-label="Supprimer le groupe"
          title="Supprimer le groupe"
          onClick={requestDelete}
        >
          <X size={12} />
        </button>
      </div>
      {dropRect && (
        <div
          className="group-drop-ghost"
          aria-hidden="true"
          style={{ left: dropRect.x, top: dropRect.y, width: dropRect.width, height: dropRect.height }}
        />
      )}
      {selected && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={minSize.width}
          minHeight={minSize.height}
          onResize={() => {
            // Premier mouvement seulement : un clic sans mouvement n'ajoute ni point d'annulation ni taille manuelle.
            if (resizing.current) return;
            checkpoint();
            resizing.current = true;
          }}
          onResizeEnd={(_event, params) => {
            if (resizing.current) resizeGroup(id, params.width, params.height);
            resizing.current = false;
          }}
        />
      )}
      {menuAt &&
        createPortal(
          <div onClick={stopPortalEvent} onMouseDown={stopPortalEvent} onContextMenu={stopPortalEvent}>
            <RadialMenu x={menuAt.x} y={menuAt.y} items={menuItems} onClose={() => setMenuAt(null)} />
          </div>,
          document.body,
        )}
    </div>
  );
}
