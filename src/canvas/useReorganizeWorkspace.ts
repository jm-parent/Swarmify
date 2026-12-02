import { useCallback } from "react";
import { useReactFlow } from "@xyflow/react";
import { useBoardApi } from "./boardStore";
import {
  cancelReorganizeMotion,
  movedBounds,
  planMoves,
  playMoves,
  prefersReducedMotion,
  snapshotRects,
} from "./animations/reorganizeMotion";
import { viewHistory } from "./viewHistory";
import { animationDuration, FIT_PADDING_PX } from "./zoom";

// Réorganise le workspace (bouton et commande chat) et garde la vue d'avant pour « Retour ».
// Sans changement : ni entrée de vue, ni cadrage ni animation.
// Les cartes glissent une à une de l'ancienne à la nouvelle position ; la caméra couvre la zone
// concernée, puis se recale sur l'ensemble une fois la séquence terminée.
export function useReorganizeWorkspace(): () => boolean {
  const store = useBoardApi();
  const { getViewport, fitView, fitBounds } = useReactFlow();
  return useCallback(() => {
    const viewport = getViewport();
    const before = snapshotRects(store.getState().nodes);
    if (!store.getState().reorganizeWorkspace()) return false;
    viewHistory.getState().remember(viewport);
    const moves = planMoves(before, snapshotRects(store.getState().nodes));
    const bounds = movedBounds(moves);
    const reduced = prefersReducedMotion();
    requestAnimationFrame(() => {
      const finalFit = () => fitView({ padding: FIT_PADDING_PX, duration: animationDuration(200) });
      if (!bounds || reduced) {
        cancelReorganizeMotion();
        finalFit();
        return;
      }
      fitBounds(bounds, { padding: FIT_PADDING_PX, duration: animationDuration(200) });
      playMoves(moves, finalFit);
    });
    return true;
  }, [store, getViewport, fitView, fitBounds]);
}
