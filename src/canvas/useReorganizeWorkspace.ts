import { useCallback } from "react";
import { useReactFlow } from "@xyflow/react";
import { useBoardApi } from "./boardStore";
import { viewHistory } from "./viewHistory";
import { animationDuration, FIT_PADDING_PX } from "./zoom";

// Réorganise le workspace (bouton et commande chat) et garde la vue d'avant pour « Retour ».
// Sans changement : ni entrée de vue, ni cadrage. Sinon, un seul cadrage de 200 ms sur l'ensemble.
export function useReorganizeWorkspace(): () => boolean {
  const store = useBoardApi();
  const { getViewport, fitView } = useReactFlow();
  return useCallback(() => {
    const viewport = getViewport();
    if (!store.getState().reorganizeWorkspace()) return false;
    viewHistory.getState().remember(viewport);
    requestAnimationFrame(() => {
      fitView({ padding: FIT_PADDING_PX, duration: animationDuration(200) });
    });
    return true;
  }, [store, getViewport, fitView]);
}
