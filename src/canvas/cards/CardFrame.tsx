import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { Handle, NodeResizer, Position } from "@xyflow/react";
import { useBoardStore } from "../boardStore";
import type { CardData } from "../types";
import { cardStateView } from "../supervision/cardStateView";
import { useHooksEnabled } from "../supervision/useHooksEnabled";

interface CardFrameProps {
  id: string;
  data: CardData;
  selected: boolean;
  // Bouton d'action placé à droite de l'en-tête (ex. fermer une session).
  headerAction?: ReactNode;
  // Garde les proportions au redimensionnement (cartes image).
  keepAspectRatio?: boolean;
  // Poignée de redimensionnement (absente des cartes dont la hauteur suit le contenu).
  resizable?: boolean;
  // Remplace le point de statut en tête (ex. logo du CLI) ; null n'affiche rien.
  leading?: ReactNode;
  // Affiche l'indicateur d'état texte + forme + couleur (cartes agent).
  showState?: boolean;
  // Teinte de fond propre à certaines cartes de correction (cf. App.css).
  tint?: "dev" | "rapport";
  // Valeur et écriture du titre, quand le titre n'est pas data.title (cartes agent : prénom recruté).
  titleValue?: string;
  onTitleChange?: (value: string) => void;
  onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
  // Ancrages invisibles de part et d'autre (carte orchestrateur) pour les liens vers ses équipes.
  linkHandles?: boolean;
  children: ReactNode;
}

// Cadre commun à tous les types de cartes : titre, statut, redimensionnement.
export function CardFrame({
  id,
  data,
  selected,
  headerAction,
  keepAspectRatio,
  resizable = true,
  leading,
  showState,
  tint,
  titleValue,
  onTitleChange,
  onContextMenu,
  linkHandles,
  children,
}: CardFrameProps) {
  const updateCard = useBoardStore((s) => s.updateCard);
  const checkpoint = useBoardStore((s) => s.checkpoint);
  const refitGroupOf = useBoardStore((s) => s.refitGroupOf);
  // Rôle du groupe parent : la carte reprend sa couleur de fond.
  const groupRole = useBoardStore((s) => {
    const parentId = s.nodes.find((n) => n.id === id)?.parentId;
    const parent = s.nodes.find((n) => n.id === parentId);
    return parent?.type === "group" ? parent.data.group?.role : undefined;
  });
  const hooksEnabled = useHooksEnabled(showState === true);
  const state = cardStateView(data.status, hooksEnabled !== false);

  return (
    <div
      className={`card status-${data.status}${selected ? " selected" : ""}`}
      data-tone={showState ? state.tone : undefined}
      data-tint={tint}
      data-group-role={groupRole}
      style={groupRole ? { "--card-role": `var(--role-${groupRole})` } as CSSProperties : undefined}
      onContextMenu={onContextMenu}
    >
      {resizable && (
        <NodeResizer
          isVisible={selected}
          minWidth={180}
          minHeight={120}
          keepAspectRatio={keepAspectRatio}
          onResizeStart={checkpoint}
          onResizeEnd={() => refitGroupOf(id)}
        />
      )}
      <div className="card-header">
        {leading !== undefined ? leading : <span className="card-status" aria-label={data.status} />}
        {showState && (
          <span className={`card-state ${state.shapeClass} ${state.colorClass}`}>
            <span className="card-state-shape" aria-hidden="true" />
            <span className="card-state-label">{state.label}</span>
          </span>
        )}
        <input
          className="nodrag card-title"
          value={titleValue ?? data.title}
          onChange={(e) => {
            const value = e.currentTarget.value;
            if (onTitleChange) onTitleChange(value);
            else updateCard(id, { title: value });
          }}
        />
        {headerAction}
      </div>
      <div className="card-body">{children}</div>
      {linkHandles && (
        <>
          <Handle id="gauche" type="source" position={Position.Left} isConnectable={false} className="card-link-handle" />
          <Handle id="droite" type="source" position={Position.Right} isConnectable={false} className="card-link-handle" />
        </>
      )}
    </div>
  );
}
