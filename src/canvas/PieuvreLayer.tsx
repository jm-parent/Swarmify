import { useMemo, useState } from "react";
import type { CorrectionRecord } from "./reviews/correction/types";
import { PieuvreView, reviewIdsOrchestrateurs } from "./PieuvreView";
import type { EquipeCarte } from "./reviews/reviewDispatch";

// Overlay de la pieuvre monté par Board quand elle est ouverte : choisit la PR parmi celles qui ont un orchestrateur.
export function PieuvreLayer({
  cartes,
  records,
  onClose,
}: {
  cartes: EquipeCarte[];
  records: Record<string, CorrectionRecord>;
  onClose: () => void;
}) {
  const reviewIds = useMemo(() => reviewIdsOrchestrateurs(cartes), [cartes]);
  const [choisi, setChoisi] = useState<string>();
  const reviewId = choisi !== undefined && reviewIds.includes(choisi) ? choisi : reviewIds[0];
  if (reviewId === undefined) return null;
  return (
    <PieuvreView
      reviewId={reviewId}
      cartes={cartes}
      correction={records[reviewId]}
      reviewIds={reviewIds}
      onChoisirReview={setChoisi}
      onClose={onClose}
    />
  );
}
