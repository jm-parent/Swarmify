import { useReactFlow } from "@xyflow/react";
import { JUMP_PADDING_PX } from "../zoom";
import { viewHistory } from "../viewHistory";

// Ajuste la vue sur la carte et donne le focus à son terminal.
export function useJumpToCard(): (cardId: string) => void {
  const { fitView, getViewport } = useReactFlow();

  return (cardId: string) => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    viewHistory.getState().remember(getViewport());
    void fitView({ nodes: [{ id: cardId }], padding: JUMP_PADDING_PX, duration: reducedMotion ? 0 : 300 });
    // Pas de registre de refs : le terminal est le textarea xterm de la carte, repéré par l'id React Flow (qui vaut l'id de carte).
    // preventScroll : le viewport React Flow est en overflow hidden, le focus ne doit pas le décaler pendant l'animation.
    document
      .querySelector<HTMLTextAreaElement>(`.react-flow__node[data-id="${cardId}"] .xterm-helper-textarea`)
      ?.focus({ preventScroll: true });
  };
}
