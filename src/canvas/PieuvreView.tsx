import { useEffect, useMemo } from "react";
import {
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { CardData } from "./types";
import { deriveEquipePR, reviewIdOrchestrateur, type EquipeCarte } from "./reviews/reviewDispatch";
import { groupesPieuvre, type PieuvreGroupe, type PieuvreMember, type PieuvreRole } from "./groups/groupOps";
import { cleAlerte, type CorrectionRecord } from "./reviews/correction/types";

const ROLE_LIBELLES: Record<PieuvreRole, string> = {
  reviewer: "Relecteurs",
  architecte: "Architectes",
  dev: "Devs",
  testeur: "Testeurs",
  autre: "Autres",
};

const ORCHESTRATEUR_ID = "pieuvre-orchestrateur";
const RAYON_RECRUES = 420;
// Libellé de rôle placé au-delà de sa rangée : les liens du centre ne le traversent pas.
const RAYON_LIBELLE = RAYON_RECRUES + 160;
// Une recrue fait ~240 px de large (minWidth 120 + padding + ligne d'état 220) : moins, elles se chevauchent.
const ESPACEMENT_RECRUES = 260;
const LIEN_MISSION_STYLE: React.CSSProperties = { stroke: "var(--accent)", strokeWidth: 2 };

function libelle(data: CardData): string {
  return data.displayName || data.title;
}

export type PieuvreStatut = "libre" | "en mission" | "en attente" | "bloquée";

const AUCUNE_ATTENTE: ReadonlySet<string> = new Set();

// Priorité : bloquée > en attente > en mission > libre. Une alerte n'est attribuée qu'à la recrue dont le personId est son agent.
// `enAttente` porte les identifiants de carte fournis par l'appelant.
export function statutRecrue(
  membre: PieuvreMember,
  correction: CorrectionRecord | undefined,
  enAttente: ReadonlySet<string>,
): PieuvreStatut {
  const personId = membre.data.personId;
  const ouvertes =
    correction && personId !== undefined
      ? (correction.alertes ?? []).filter(
          (a) =>
            a.agent === personId &&
            !(correction.alertesAcquittees ?? []).includes(cleAlerte(a, correction.reviewId)),
        )
      : [];
  if (ouvertes.some((a) => a.kind === "blocage")) return "bloquée";
  if (enAttente.has(membre.id) || ouvertes.some((a) => a.kind === "decision" && a.reponse === undefined)) {
    return "en attente";
  }
  return membre.data.assignment === "en mission" ? "en mission" : "libre";
}

// Disposition pure : orchestrateur au centre, un libellé par rôle présent, recrues en rangée sur un rayon.
// Chaque groupe occupe un secteur du cercle ; les groupes sont répartis à intervalles égaux, en partant du haut.
export function disposerPieuvre(
  orchestrateur: PieuvreMember | undefined,
  groupes: PieuvreGroupe[],
  correction?: CorrectionRecord,
  enAttente: ReadonlySet<string> = AUCUNE_ATTENTE,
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
      const statut = statutRecrue(membre, correction, enAttente);
      nodes.push({
        id,
        type: "recrue",
        position: {
          x: dir.x * RAYON_RECRUES + tangente.x * decalage,
          y: dir.y * RAYON_RECRUES + tangente.y * decalage,
        },
        data: {
          nom: libelle(membre.data),
          statut,
          ligne: statut === "libre" ? "" : (membre.data.statusLine ?? ""),
        },
        draggable: false,
      });
      // Le flux (pointillés animés, couleur d'accent) ne circule que sur le lien d'une recrue en mission.
      const enMission = membre.data.assignment === "en mission";
      edges.push({
        id: `pieuvre-lien-${membre.id}`,
        source: ORCHESTRATEUR_ID,
        target: id,
        animated: enMission,
        style: enMission ? LIEN_MISSION_STYLE : undefined,
      });
    });
  });
  return { nodes, edges };
}

// Revues des cartes orchestrateur présentes sur le canevas, sans doublon, dans l'ordre d'entrée.
export function reviewIdsOrchestrateurs(cartes: EquipeCarte[]): string[] {
  const ids = new Set<string>();
  for (const { data } of cartes) {
    const reviewId = reviewIdOrchestrateur(data);
    if (reviewId !== undefined) ids.add(reviewId);
  }
  return [...ids];
}

const OVERLAY_STYLE: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 1000,
  display: "flex",
  flexDirection: "column",
  background: "var(--bg-canvas)",
};

const CANVAS_STYLE: React.CSSProperties = { flex: 1, minHeight: 0, position: "relative" };

const MESSAGE_STYLE: React.CSSProperties = { padding: 16 };

const BARRE_STYLE: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, padding: "8px 16px" };

const FERMER_STYLE: React.CSSProperties = { marginLeft: "auto", fontSize: 18, lineHeight: 1, cursor: "pointer" };

const RECRUE_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 2,
  padding: "6px 10px",
  borderRadius: 6,
  border: "1px solid var(--border-strong)",
  background: "var(--bg-surface)",
  color: "inherit",
  minWidth: 120,
};

const STATUT_STYLE: React.CSSProperties = { fontSize: 12, opacity: 0.8 };

const LIGNE_STYLE: React.CSSProperties = {
  fontSize: 11,
  opacity: 0.7,
  maxWidth: 220,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

type DonneesRecrue = { nom: string; statut: PieuvreStatut; ligne: string };

function NoeudRecrue({ data }: NodeProps<Node<DonneesRecrue, "recrue">>) {
  return (
    <div style={RECRUE_STYLE}>
      <Handle type="target" position={Position.Top} />
      <strong>{data.nom}</strong>
      <span style={STATUT_STYLE}>{data.statut}</span>
      {data.ligne !== "" && (
        <span style={LIGNE_STYLE} title={data.ligne}>
          {data.ligne}
        </span>
      )}
    </div>
  );
}

const nodeTypes = { recrue: NoeudRecrue };

// Recadre la vue quand l'ensemble des nœuds change (fitView de ReactFlow ne s'applique qu'au montage).
function RecadrageAuto({ cle }: { cle: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    fitView();
  }, [cle, fitView]);
  return null;
}

export function PieuvreView({
  reviewId,
  cartes,
  correction,
  enAttente = AUCUNE_ATTENTE,
  reviewIds,
  onChoisirReview,
  onClose,
}: {
  reviewId: string;
  cartes: EquipeCarte[];
  correction?: CorrectionRecord;
  enAttente?: ReadonlySet<string>;
  // Choix de PR affiché quand il y en a plusieurs ; onChoisirReview reçoit le reviewId retenu.
  reviewIds?: string[];
  onChoisirReview?: (reviewId: string) => void;
  // Sans onClose, pas de bouton fermer.
  onClose?: () => void;
}) {
  const equipe = useMemo(() => deriveEquipePR(cartes, reviewId), [cartes, reviewId]);
  const { nodes, edges } = useMemo(
    () => disposerPieuvre(equipe.orchestrateur, groupesPieuvre(equipe.recrues), correction, enAttente),
    [equipe, correction, enAttente],
  );
  const cleNoeuds = nodes.map((n) => n.id).join("|");

  const barre = (
    <div className="agent-toolbar" style={BARRE_STYLE}>
      {reviewIds !== undefined && reviewIds.length > 1 && (
        <select aria-label="Pull request" value={reviewId} onChange={(e) => onChoisirReview?.(e.target.value)}>
          {reviewIds.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      )}
      {onClose && (
        <button type="button" aria-label="Fermer la pieuvre" title="Fermer la pieuvre" style={FERMER_STYLE} onClick={onClose} autoFocus>
          ×
        </button>
      )}
    </div>
  );

  if (!equipe.orchestrateur) {
    return (
      <div style={OVERLAY_STYLE}>
        {barre}
        <p style={MESSAGE_STYLE}>Aucun orchestrateur pour cette PR.</p>
      </div>
    );
  }

  return (
    <div style={OVERLAY_STYLE} role="dialog" aria-label="Pieuvre de l'équipe">
      {barre}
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
            nodeTypes={nodeTypes}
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
