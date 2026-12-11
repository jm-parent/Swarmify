import { useEffect, useMemo } from "react";
import { ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { CardData } from "./types";
import { deriveEquipePR, type EquipeCarte } from "./reviews/reviewDispatch";
import { groupesPieuvre, type PieuvreGroupe, type PieuvreMember, type PieuvreRole } from "./groups/groupOps";

const ROLE_LIBELLES: Record<PieuvreRole, string> = {
  reviewer: "Reviewers",
  architecte: "Architectes",
  dev: "Devs",
  testeur: "Testeurs",
  autre: "Autres",
};

const ORCHESTRATEUR_ID = "pieuvre-orchestrateur";
const RAYON_RECRUES = 420;
// Libellé de rôle placé au-delà de sa rangée : les liens du centre ne le traversent pas.
const RAYON_LIBELLE = RAYON_RECRUES + 160;
const ESPACEMENT_RECRUES = 180;

function libelle(data: CardData): string {
  return data.displayName || data.title;
}

// Disposition pure : orchestrateur au centre, un libellé par rôle présent, recrues en rangée sur un rayon.
// Chaque groupe occupe un secteur du cercle ; les groupes sont répartis à intervalles égaux, en partant du haut.
export function disposerPieuvre(
  orchestrateur: PieuvreMember | undefined,
  groupes: PieuvreGroupe[],
): { nodes: Node[]; edges: Edge[] } {
  if (!orchestrateur) return { nodes: [], edges: [] };
  const nodes: Node[] = [
    { id: ORCHESTRATEUR_ID, position: { x: 0, y: 0 }, data: { label: libelle(orchestrateur.data) } },
  ];
  const edges: Edge[] = [];
  groupes.forEach((groupe, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / groupes.length;
    const dir = { x: Math.cos(angle), y: Math.sin(angle) };
    const tangente = { x: -dir.y, y: dir.x };
    nodes.push({
      id: `pieuvre-role-${groupe.role}`,
      position: { x: dir.x * RAYON_LIBELLE, y: dir.y * RAYON_LIBELLE },
      data: { label: ROLE_LIBELLES[groupe.role] },
      selectable: false,
      draggable: false,
    });
    groupe.membres.forEach((membre, j) => {
      const decalage = (j - (groupe.membres.length - 1) / 2) * ESPACEMENT_RECRUES;
      const id = `pieuvre-recrue-${membre.id}`;
      nodes.push({
        id,
        position: {
          x: dir.x * RAYON_RECRUES + tangente.x * decalage,
          y: dir.y * RAYON_RECRUES + tangente.y * decalage,
        },
        data: { label: libelle(membre.data) },
        draggable: false,
      });
      edges.push({
        id: `pieuvre-lien-${membre.id}`,
        source: ORCHESTRATEUR_ID,
        target: id,
        animated: membre.data.assignment === "en mission",
      });
    });
  });
  return { nodes, edges };
}

const OVERLAY_STYLE: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 1000,
  display: "flex",
  flexDirection: "column",
  background: "var(--bg, #111)",
};

const CANVAS_STYLE: React.CSSProperties = { flex: 1, minHeight: 0, position: "relative" };

const MESSAGE_STYLE: React.CSSProperties = { padding: 16 };

// Recadre la vue quand l'ensemble des nœuds change (fitView de ReactFlow ne s'applique qu'au montage).
function RecadrageAuto({ cle }: { cle: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    fitView();
  }, [cle, fitView]);
  return null;
}

export function PieuvreView({ reviewId, cartes }: { reviewId: string; cartes: EquipeCarte[] }) {
  const equipe = useMemo(() => deriveEquipePR(cartes, reviewId), [cartes, reviewId]);
  const { nodes, edges } = useMemo(
    () => disposerPieuvre(equipe.orchestrateur, groupesPieuvre(equipe.recrues)),
    [equipe],
  );
  const cleNoeuds = nodes.map((n) => n.id).join("|");

  if (!equipe.orchestrateur) {
    return (
      <div style={OVERLAY_STYLE}>
        <p style={MESSAGE_STYLE}>Aucun orchestrateur pour cette PR.</p>
      </div>
    );
  }

  return (
    <div style={OVERLAY_STYLE}>
      {equipe.orchestrateurs.length > 1 && (
        <p role="alert" style={MESSAGE_STYLE}>
          Donnée incohérente : {equipe.orchestrateurs.length} orchestrateurs pour cette PR. Seul le premier est affiché.
        </p>
      )}
      <div style={CANVAS_STYLE}>
        <ReactFlowProvider>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            fitView
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
          >
            <RecadrageAuto cle={cleNoeuds} />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
    </div>
  );
}
